// SPDX-License-Identifier: GPL-3.0-only

typedef struct {
    double in_phase, quadrature;
} projection_t;

static float reference_i[MAX_SAMPLES], reference_q[MAX_SAMPLES];

static projection_t project_reference(const float* signal, int aligned, int from, int to, int stride, int samples) {
    projection_t projection = {0};
    for (int j = from; j < to; j += stride) {
        const int index = aligned + j;
        if (index < 0 || index >= samples) continue;
        projection.in_phase += signal[index] * reference_i[j];
        projection.quadrature += signal[index] * reference_q[j];
    }
    return projection;
}

// Phase is continuous across symbol transitions in the reconstructed signal.
// Fit in blocks to track residual tuning error and amplitude variation.
static void subtract_coherent(float* signal, const monitor_t* monitor, const ftx_message_t* message,
                           const ftx_candidate_t* candidate, int ft4, int samples) {
    uint8_t tones[FT4_NN];
    if (ft4) ft4_encode(message->payload, tones);
    else ft8_encode(message->payload, tones);
    const int block = monitor->block_size;
    const int symbols = ft4 ? FT4_NN : FT8_NN;
    const int start = (candidate->time_offset - 1) * block +
        candidate->time_sub * monitor->subblock_size;
    const float hz = (monitor->min_bin + candidate->freq_offset +
        (float)candidate->freq_sub / monitor->wf.freq_osr) / monitor->symbol_period;
    synth_gfsk(tones, symbols, hz, ft4 ? FT4_SYMBOL_BT : FT8_SYMBOL_BT,
               monitor->symbol_period, SAMPLE_RATE, reference_i, reference_q);

    int aligned = start;
    double best = -1.;
    // The FFT locator supplies a coarse start; choose the alignment with the
    // highest projection energy within half a symbol of that estimate.
    for (int shift = -4; shift <= 4; ++shift) {
        const int trial = start + shift * block / 8;
        double energy = 0.;
        for (int symbol = 0; symbol < symbols; ++symbol) {
            const projection_t p = project_reference(signal, trial, symbol * block, (symbol + 1) * block, 8, samples);
            energy += p.in_phase * p.in_phase + p.quadrature * p.quadrature;
        }
        if (energy > best) {
            best = energy;
            aligned = trial;
        }
    }

    projection_t fitted[FT4_NN];
    for (int symbol = 0; symbol < symbols; ++symbol) {
        const projection_t p = project_reference(signal, aligned, symbol * block, (symbol + 1) * block, 1, samples);
        fitted[symbol].in_phase = 2. * p.in_phase / block;
        fitted[symbol].quadrature = 2. * p.quadrature / block;
    }
    // Estimate the residual carrier offset from the phase advance between
    // adjacent projections, then interpolate their complex coefficients.
    double re = 0., im = 0.;
    for (int symbol = 1; symbol < symbols; ++symbol) {
        const projection_t a = fitted[symbol - 1], b = fitted[symbol];
        re += a.in_phase * b.in_phase + a.quadrature * b.quadrature;
        im += a.in_phase * b.quadrature - a.quadrature * b.in_phase;
    }
    const double phase = atan2(im, re);
    const double step = phase / block, r = cos(step), q = sin(step);
    const double inverse_r = cos(phase), inverse_q = -sin(phase);
    for (int left = -1; left < symbols; ++left) {
        const int center = left * block + block / 2;
        const int lo = left < 0 ? 0 : left;
        const int hi = left + 1 < symbols ? left + 1 : left;
        const projection_t a = fitted[lo], b = fitted[hi];
        double x = 1., y = 0.;
        for (int offset = 0; offset < block; ++offset) {
            const int j = center + offset, k = aligned + j;
            if (j >= 0 && j < symbols * block && k >= 0 && k < samples) {
                const double frac = (double)offset / block;
                const double u = x * inverse_r - y * inverse_q;
                const double v = x * inverse_q + y * inverse_r;
                const double real = (1. - frac) * (a.in_phase * x - a.quadrature * y)
                                      + frac * (b.in_phase * u - b.quadrature * v);
                const double imag = (1. - frac) * (a.in_phase * y + a.quadrature * x)
                                      + frac * (b.in_phase * v + b.quadrature * u);
                signal[k] -= real * reference_i[j] + imag * reference_q[j];
            }
            const double next = x * r - y * q;
            y = x * q + y * r;
            x = next;
        }
    }
}
