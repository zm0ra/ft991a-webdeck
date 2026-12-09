// SPDX-License-Identifier: GPL-3.0-only

typedef struct {
    uint64_t bits[3];
} osd_word_t;

static bool osd_bit(const osd_word_t* word, int bit) {
    return (word->bits[bit / 64] >> (bit % 64)) & 1;
}

static void osd_set(osd_word_t* word, int bit) {
    word->bits[bit / 64] |= UINT64_C(1) << (bit % 64);
}

static void osd_xor(osd_word_t* word, const osd_word_t* other) {
    for (int i = 0; i < 3; ++i) word->bits[i] ^= other->bits[i];
}

// Match the hard decisions on the most reliable independent columns of the
// generator, then try changing up to two of the least reliable basis bits.
static bool osd_recover(const float* llr, uint8_t* result) {
    enum { WEAK_BITS = 14 };
    int order[FTX_LDPC_N];
    float weight[FTX_LDPC_N];
    osd_word_t hard = {0};
    float total = 0.f;
    for (int bit = 0; bit < FTX_LDPC_N; ++bit) {
        weight[bit] = fabsf(llr[bit]);
        total += weight[bit];
        if (llr[bit] > 0) osd_set(&hard, bit);
        int i = bit;
        while (i > 0 && weight[order[i - 1]] < weight[bit]) {
            order[i] = order[i - 1];
            --i;
        }
        order[i] = bit;
    }
    if (!isfinite(total) || total <= 0.f) return false;

    osd_word_t basis[FTX_LDPC_K] = {0};
    int pivots[FTX_LDPC_K];
    for (int bit = 0; bit < FTX_LDPC_K; ++bit) {
        osd_set(&basis[bit], bit);
        for (int row = 0; row < FTX_LDPC_M; ++row)
            if (kFTX_LDPC_generator[row][bit / 8] & (0x80u >> (bit % 8)))
                osd_set(&basis[bit], FTX_LDPC_K + row);
    }
    int rank = 0;
    for (int i = 0; i < FTX_LDPC_N && rank < FTX_LDPC_K; ++i) {
        const int col = order[i];
        int row = rank;
        while (row < FTX_LDPC_K && !osd_bit(&basis[row], col)) ++row;
        if (row == FTX_LDPC_K) continue;
        const osd_word_t pivot = basis[row];
        basis[row] = basis[rank];
        basis[rank] = pivot;
        pivots[rank] = col;
        for (int j = 0; j < FTX_LDPC_K; ++j)
            if (j != rank && osd_bit(&basis[j], col)) osd_xor(&basis[j], &pivot);
        ++rank;
    }
    if (rank != FTX_LDPC_K) return false;

    osd_word_t seed = {0};
    for (int i = 0; i < FTX_LDPC_K; ++i)
        if (osd_bit(&hard, pivots[i])) osd_xor(&seed, &basis[i]);

    // Keep an absolute confidence gate in addition to CRC. Searching
    // several codewords makes CRC alone a weaker discriminator.
    float best = total * 0.13f;
    bool found = false;
    for (int i = -1; i < WEAK_BITS; ++i) {
        osd_word_t one = seed;
        if (i >= 0) osd_xor(&one, &basis[FTX_LDPC_K - 1 - i]);
        for (int j = i; j < (i < 0 ? 0 : WEAK_BITS); ++j) {
            osd_word_t trial = one;
            if (j > i) osd_xor(&trial, &basis[FTX_LDPC_K - 1 - j]);
            if (!(trial.bits[0] | trial.bits[1] | trial.bits[2])) continue;
            uint8_t data[FTX_LDPC_K_BYTES] = {0};
            for (int bit = 0; bit < FTX_LDPC_K; ++bit)
                if (osd_bit(&trial, bit)) data[bit / 8] |= 0x80u >> (bit % 8);
            const uint16_t crc = ftx_extract_crc(data);
            data[9] &= 0xf8;
            data[10] = 0;
            if (crc != ftx_compute_crc(data, 82)) continue;

            osd_xor(&trial, &hard);
            float cost = 0.f;
            int errors = 0;
            for (int bit = 0; bit < FTX_LDPC_N; ++bit) {
                if (!osd_bit(&trial, bit)) continue;
                cost += weight[bit];
                ++errors;
            }
            if (errors > 36 || cost >= best) continue;
            best = cost;
            found = true;
            osd_xor(&trial, &hard);
            for (int bit = 0; bit < FTX_LDPC_N; ++bit) result[bit] = osd_bit(&trial, bit);
        }
    }
    return found;
}
