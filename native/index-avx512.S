# void md_index_avx512(const char *text, size_t size, uint64_t *bits)
#
# One bit per byte of `text`: set where the Markdown converter has to look. 256
# bytes a step, so it reads and writes past the end: both have room for it.
#
# A space after a space is one. Otherwise, a byte is special when the entries of its two halves share a bit. The halves
# of all special ones, by bit:
#   1: \0 \t \n \r    2: ! " & *    4: : < >    8: [ \ ] _    16: `    32: | ~    64: @
#if defined(__x86_64__)
.intel_syntax noprefix
.section .rodata
.align 64
low:  .rept 4
      .byte 1|16|64, 2, 2, 0, 0, 0, 2, 0, 0, 1, 1|2|4, 8, 4|8|32, 1|8, 4|32, 8
      .endr
high: .rept 4
      .byte 1, 0, 2, 4, 64, 8, 16, 32, 0, 0, 0, 0, 0, 0, 0, 0
      .endr
half: .fill 64, 1, 15
space: .fill 64, 1, 32
.text
.macro CLASSIFY i, a, b
    vmovdqu64 \a, [rdi + 64*\i]
    vpcmpeqb k5, \a, zmm28       # a space right after a space
    kmovq rcx, k5
    lea r9, [rcx + rcx]
    or r9, r8
    and r9, rcx
    shr rcx, 63
    mov r8, rcx
    vpsrlw \b, \a, 4
    vpandq \b, \b, zmm31
    vpshufb \a, zmm29, \a       # nothing for bytes from 0x80
    vpshufb \b, zmm30, \b
    vptestmb k\i, \a, \b
    kmovq rax, k\i
    or rax, r9
    mov [rdx + 8*\i], rax
.endm
.globl md_index_avx512
md_index_avx512:
    vmovdqa64 zmm29, [rip + low]
    vmovdqa64 zmm30, [rip + high]
    vmovdqa64 zmm31, [rip + half]
    vmovdqa64 zmm28, [rip + space]
    xor r8d, r8d
1:  CLASSIFY 0, zmm16, zmm17
    CLASSIFY 1, zmm18, zmm19
    CLASSIFY 2, zmm20, zmm21
    CLASSIFY 3, zmm22, zmm23
    add rdi, 256
    add rdx, 32
    sub rsi, 256
    ja 1b
    ret
#endif
.section .note.GNU-stack,"",@progbits
