// void md_index_neon(const char *text, size_t size, uint64_t *bits)
//
// As md_index_avx512 (see there), for ARM: 64 bytes a step.
#if defined(__aarch64__)
#if defined(__APPLE__)
#define NAME(x) _##x
#else
#define NAME(x) x
#endif
.text
.align 4
Llow:  .byte 1|16|64, 2, 2, 0, 0, 0, 2, 0, 0, 1, 1|2|4, 8, 4|8|32, 1|8, 4|32, 8
Lhigh: .byte 1, 0, 2, 4, 64, 8, 16, 32, 0, 0, 0, 0, 0, 0, 0, 0
Lbits: .byte 1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128

// \to: a bit for each byte of v4 to v7 that is not zero (all ones, or zero)
.macro BITS to
    and v4.16b, v4.16b, v31.16b
    and v5.16b, v5.16b, v31.16b
    and v6.16b, v6.16b, v31.16b
    and v7.16b, v7.16b, v31.16b
    addp v4.16b, v4.16b, v5.16b
    addp v6.16b, v6.16b, v7.16b
    addp v4.16b, v4.16b, v6.16b
    addp v4.16b, v4.16b, v4.16b
    fmov \to, d4
.endm
.macro EQUAL to, with
    cmeq v4.16b, v0.16b, \with\().16b
    cmeq v5.16b, v1.16b, \with\().16b
    cmeq v6.16b, v2.16b, \with\().16b
    cmeq v7.16b, v3.16b, \with\().16b
    BITS \to
.endm
.macro CLASSIFY of, to
    ushr v16.16b, \of\().16b, #4
    and v17.16b, \of\().16b, v28.16b
    tbl v16.16b, {v30.16b}, v16.16b     // nothing for bytes from 0x80
    tbl v17.16b, {v29.16b}, v17.16b
    cmtst \to\().16b, v16.16b, v17.16b
.endm
.globl NAME(md_index_neon)
NAME(md_index_neon):
    adr x9, Llow
    ldr q29, [x9]
    adr x9, Lhigh
    ldr q30, [x9]
    adr x9, Lbits
    ldr q31, [x9]
    movi v28.16b, #15
    movi v27.16b, #32
    movi v26.16b, #'w'
    movi v25.16b, #'.'
    mov x10, #0
    mov x11, #0
1:  ld1 {v0.16b, v1.16b, v2.16b, v3.16b}, [x0], #64
    EQUAL x3, v27               // spaces after spaces; x10: those before
    extr x4, x3, x10, #63
    and x4, x4, x3
    mov x10, x3
    EQUAL x3, v26               // the point of `www.`; x11: the w before
    extr x5, x3, x11, #63
    extr x6, x3, x11, #62
    and x5, x5, x6
    mov x11, x3
    cbz x5, 2f
    EQUAL x3, v25
    and x5, x5, x3
    orr x4, x4, x5
2:  CLASSIFY v0, v4
    CLASSIFY v1, v5
    CLASSIFY v2, v6
    CLASSIFY v3, v7
    BITS x3
    orr x4, x4, x3
    str x4, [x2], #8
    subs x1, x1, #64
    b.hi 1b
    ret
#endif
#if defined(__linux__)
.section .note.GNU-stack,"",%progbits
#endif
