// SPDX-License-Identifier: GPL-3.0-only
#include <math.h>
#include <string.h>
#include "common/common.h"
#include "common/monitor.h"
#include "ft8/message.h"
#include "ft8/encode.h"
#include "ft8/debug.h"
#include "gfsk.inc"

enum {
    SAMPLE_RATE = 12000, MAX_SAMPLES = 180000, MAX_RESULTS = 80,
    FIRST_PASS_CANDIDATES = 140, RECOVERY_CANDIDATES = 240
};
static float pcm[MAX_SAMPLES];
static float residual[MAX_SAMPLES];
static float coherent_residual[MAX_SAMPLES];
typedef struct {
    char text[FTX_MAX_MESSAGE_LENGTH];
    float hz, time_sec, snr_db;
    int score;
} decode_result_t;

static decode_result_t results[MAX_RESULTS];
static decode_result_t recovered[MAX_RESULTS];

float* ftx_pcm(void) { return pcm; }
const char* ftx_text(int i) { return results[i].text; }
float ftx_hz(int i) { return results[i].hz; }
float ftx_time(int i) { return results[i].time_sec; }
float ftx_snr(int i) { return results[i].snr_db; }
int ftx_score(int i) { return results[i].score; }

static char tx_text[FTX_MAX_MESSAGE_LENGTH];
char* ftx_tx_text(void) { return tx_text; }

int ftx_encode_pcm(int ft4, float tone_hz) {
    if (!isfinite(tone_hz) || tone_hz < 50 || tone_hz > 4400) return 0;
    ftx_message_t message;
    if (ftx_message_encode(&message, NULL, tx_text) != FTX_MESSAGE_RC_OK) return 0;

    // Reject a legal payload that the library would display as a different
    // message (e.g. unsupported callsign or silently normalized report).
    char rendered[FTX_MAX_MESSAGE_LENGTH];
    ftx_message_offsets_t offsets;
    if (ftx_message_decode(&message, NULL, rendered, &offsets) != FTX_MESSAGE_RC_OK ||
        strcmp(rendered, tx_text) != 0) return 0;

    uint8_t tones[FT4_NN];
    if (ft4) ft4_encode(message.payload, tones);
    else ft8_encode(message.payload, tones);
    int count = ft4 ? FT4_NN : FT8_NN;
    float period = ft4 ? FT4_SYMBOL_PERIOD : FT8_SYMBOL_PERIOD;
    synth_gfsk(tones, count, tone_hz, ft4 ? FT4_SYMBOL_BT : FT8_SYMBOL_BT, period, SAMPLE_RATE, pcm, NULL);
    return count * (int)lroundf(period * SAMPLE_RATE);
}

// Estimate signal power on the decoded tone track and local noise density.
// Median spectral noise power equals ln(2) times the mean for white noise.
// The analysis window is Hann with noise bandwidth 1.5 FFT bins.
static float report_snr(const monitor_t* m, const ftx_candidate_t* c,
                        const ftx_message_t* msg, int ft4) {
    uint8_t tones[FT4_NN];
    if (ft4) ft4_encode(msg->payload, tones);
    else ft8_encode(msg->payload, tones);
    int noise_hist[256] = {0};
    int count = 0, noise_count = 0;
    double track_power = 0;
    const int ntones = ft4 ? 4 : 8;
    for (int i = 1; i < (ft4 ? FT4_NN : FT8_NN) - 1; ++i) {
        const int block = c->time_offset + i;
        if (block < 0 || block >= m->wf.num_blocks) continue;
        const int base = ((block * m->wf.time_osr + c->time_sub) * m->wf.freq_osr + c->freq_sub) * m->wf.num_bins;
        const uint8_t* spectrum = m->wf.mag + base;
        const int bin = c->freq_offset + tones[i];
        if (bin < 0 || bin >= m->wf.num_bins) continue;
        track_power += pow(10.0, spectrum[bin] / 20.0);
        ++count;
        for (int j = 3; j < 20; ++j) {
            const int below = c->freq_offset - j, above = c->freq_offset + ntones + j;
            if (below >= 0) { ++noise_hist[spectrum[below]]; ++noise_count; }
            if (above < m->wf.num_bins) { ++noise_hist[spectrum[above]]; ++noise_count; }
        }
    }
    if (!count || !noise_count) return NAN;
    int median = 0, cumulative = noise_hist[0];
    while (median < 255 && cumulative * 2 < noise_count) cumulative += noise_hist[++median];
    if (!median) return NAN; // Noise is below the waterfall quantization floor.
    const double mean_noise = pow(10.0, median / 20.0) / log(2.0);
    const double ratio = track_power / (count * mean_noise) - 1.0;
    if (ratio <= 0) return NAN;
    // A single Hann bin undercounts the power spread by GFSK transitions and
    // off-grid carriers. Median bias measured separately with 2500 Hz AWGN
    // reference vectors (scripts/bench-ftx-snr.mjs).
    const double track_loss_db = ft4 ? 1.5 : 1.75;
    return track_loss_db + 10.0 * log10(ratio * (1.5 * SAMPLE_RATE / (2 * m->block_size)) / 2500.0);
}

// Fit both quadratures of each decoded tone against the residual. Use the
// center of the symbol for the fit and taper near transitions, where the
// transmitter's pulse shaping and coarse timing make the fit less certain.
static void subtract_track(float* signal, const monitor_t* monitor, const ftx_message_t* message,
                           const ftx_candidate_t* candidate, int ft4, int samples) {
    uint8_t tones[FT4_NN];
    if (ft4) ft4_encode(message->payload, tones);
    else ft8_encode(message->payload, tones);
    const int block = monitor->block_size;
    const int start = (candidate->time_offset - 1) * block +
        candidate->time_sub * monitor->subblock_size;
    const float base = monitor->min_bin + candidate->freq_offset +
        (float)candidate->freq_sub / monitor->wf.freq_osr;
    for (int sym = 0; sym < (ft4 ? FT4_NN : FT8_NN); ++sym) {
        const int from = start + sym * block;
        if (from < 0 || from + block > samples) continue;
        const double step = 2. * M_PI * (base + tones[sym]) / block;
        const double r = cos(step), q = sin(step);
        double x = 1., y = 0.;
        double a = 0., b = 0., xx = 0., yy = 0., xy = 0.;
        for (int j = 0; j < block; ++j) {
            if (j >= block / 5 && j < 4 * block / 5) {
                const double sample = signal[from + j];
                a += sample * x;
                b += sample * y;
                xx += x * x;
                yy += y * y;
                xy += x * y;
            }
            const double next = x * r - y * q;
            y = x * q + y * r;
            x = next;
        }
        const double det = xx * yy - xy * xy;
        const double real = (a * yy - b * xy) / det;
        const double imag = (b * xx - a * xy) / det;
        x = 1.; y = 0.;
        const float ramp = block * 0.22f;
        for (int j = 0; j < block; ++j) {
            const float edge = j < block - 1 - j ? j : block - 1 - j;
            const float envelope = fminf(1.f, edge / ramp);
            signal[from + j] -= envelope * (real * x + imag * y);
            const double next = x * r - y * q;
            y = x * q + y * r;
            x = next;
        }
    }
}

#include "coherent.inc"

static bool same_signal(const decode_result_t* left, const decode_result_t* right, float tolerance) {
    return fabsf(left->hz - right->hz) < tolerance && !strcmp(left->text, right->text);
}

typedef enum { FIRST_PASS, TONE_RECOVERY, COHERENT_RECOVERY, SOFT_RECOVERY } ftx_pass_t;

enum { SOFT_RECOVERY_MIN_SIGNALS = 4 };

static int decode_pass(int ft4, int samples, ftx_pass_t pass, bool subtract,
                       float* signal, decode_result_t* output, int count,
                       float f_min, float f_max, bool coarse_soft) {
    const bool refine = pass == SOFT_RECOVERY;
    const int time_grid = refine && !coarse_soft ? 8 : 4;
    const int frequency_grid = ft4 ? 2 : time_grid;
    const monitor_config_t cfg = {
        .f_min = f_min, .f_max = f_max, .sample_rate = SAMPLE_RATE,
        .time_osr = pass == FIRST_PASS ? 2 : time_grid,
        .freq_osr = pass == FIRST_PASS ? 2 : frequency_grid,
        .protocol = ft4 ? FTX_PROTOCOL_FT4 : FTX_PROTOCOL_FT8
    };
    monitor_t monitor;
    monitor_init(&monitor, &cfg);
    for (int i = 0; i + monitor.block_size <= samples; i += monitor.block_size)
        monitor_process(&monitor, signal + i);

    ftx_candidate_t candidates[RECOVERY_CANDIDATES];
    const int limit = pass == FIRST_PASS ? FIRST_PASS_CANDIDATES : RECOVERY_CANDIDATES;
    const int n = ftx_find_candidates(&monitor.wf, limit, candidates, 10);
    const float tone_spacing = 1.f / monitor.symbol_period;
    for (int i = 0; i < n && count < MAX_RESULTS; ++i) {
        const ftx_candidate_t* c = candidates + i;
        ftx_message_t msg;
        ftx_decode_status_t status;
        if (!ftx_decode_candidate(&monitor.wf, c, 25, pass != FIRST_PASS,
                                  pass >= COHERENT_RECOVERY, refine, &msg, &status)) continue;
        ftx_message_offsets_t offsets;
        decode_result_t* hit = output + count;
        if (ftx_message_decode(&msg, NULL, hit->text, &offsets) != FTX_MESSAGE_RC_OK || !hit->text[0]) continue;

        hit->hz = (monitor.min_bin + c->freq_offset + (float)c->freq_sub / cfg.freq_osr) / monitor.symbol_period;
        bool duplicate = false;
        for (int j = 0; j < count; ++j) {
            if (same_signal(output + j, hit, tone_spacing)) {
                duplicate = true;
                break;
            }
        }
        if (duplicate) continue;

        // The two-symbol trailing analysis window introduces one symbol of delay.
        hit->time_sec = (c->time_offset + (float)c->time_sub / cfg.time_osr - 1.f) * monitor.symbol_period;
        hit->score = c->score;
        hit->snr_db = report_snr(&monitor, c, &msg, ft4);
        ++count;

        if (subtract && pass != COHERENT_RECOVERY)
            subtract_track(signal, &monitor, &msg, c, ft4, samples);
        if (subtract && pass != TONE_RECOVERY)
            subtract_coherent(coherent_residual, &monitor, &msg, c, ft4, samples);
    }
    monitor_free(&monitor);
    return count;
}

static int recover_slot(int ft4, int samples, ftx_pass_t method,
                        float* signal, decode_result_t* output, int first,
                        float f_min, float f_max) {
    const int second = decode_pass(ft4, samples, method, true, signal, output, first, f_min, f_max, false);
    if (second == first || second == MAX_RESULTS) return second;
    return decode_pass(ft4, samples, method, false, signal, output, second, f_min, f_max, false);
}

int ftx_read(int ft4, int samples, int reply_priority, float reply_hz) {
    if (samples != (ft4 ? MAX_SAMPLES / 2 : MAX_SAMPLES)) return -1;
    memcpy(residual, pcm, samples * sizeof(*pcm));
    memcpy(coherent_residual, pcm, samples * sizeof(*pcm));

    // Both recovery methods start from the same first-pass detections and
    // use independent residuals. Retain the earlier output on duplicates.
    const int first = decode_pass(ft4, samples, FIRST_PASS, true, residual, results, 0, 50, 4500, false);
    if (first == MAX_RESULTS) return first;
    memcpy(recovered, results, first * sizeof(*recovered));
    int count = recover_slot(ft4, samples, TONE_RECOVERY, residual, results, first, 50, 4500);
    if (!first || count == MAX_RESULTS) return count;
    const int alternate = recover_slot(ft4, samples, COHERENT_RECOVERY, coherent_residual, recovered, first, 50, 4500);
    const float tolerance = 1.f / (ft4 ? FT4_SYMBOL_PERIOD : FT8_SYMBOL_PERIOD);
    for (int i = first; i < alternate && count < MAX_RESULTS; ++i) {
        bool duplicate = false;
        for (int j = 0; j < count; ++j) {
            if (same_signal(results + j, recovered + i, tolerance)) {
                duplicate = true;
                break;
            }
        }
        if (!duplicate) results[count++] = recovered[i];
    }
    // During an active FT8 contact, spend the extra pass in the selected
    // correspondent's guarded frequency window instead of rescanning all HF.
    if (!ft4 && first >= SOFT_RECOVERY_MIN_SIGNALS && count < MAX_RESULTS) {
        if (reply_priority && isfinite(reply_hz) && reply_hz >= 200 && reply_hz <= 3000) {
            const float low = fmaxf(50, reply_hz - 50);
            const float high = fminf(4500, reply_hz + 50);
            count = decode_pass(ft4, samples, SOFT_RECOVERY, false, coherent_residual,
                                results, count, low, high, true);
        } else if (!reply_priority) {
            count = decode_pass(ft4, samples, SOFT_RECOVERY, false, coherent_residual,
                                results, count, 50, 4500, false);
        }
    }
    return count;
}
