# The parts of the Markdown converter that are worth assembly, for AVX-512.
#if defined(__x86_64__)
.intel_syntax noprefix

# void md_index_avx512(const char *text, size_t size, uint64_t *bits)
#
# One bit per byte of `text`: set where the converter has to look. 256 bytes a
# step, so it reads and writes past the end: both have room for it.
#
# That is at a space after a space, at the point of `www.`, and at the bytes
# whose halves have entries below that share a bit. The halves, by bit:
#   1: \0 \t \n \r    2: ! " & *    4: : < >    8: [ \ ] _    16: `    32: | ~    64: @
.section .rodata
.align 64
low:  .rept 4
      .byte 1|16|64, 2, 2, 0, 0, 0, 2, 0, 0, 1, 1|2|4, 8, 4|8|32, 1|8, 4|32, 8
      .endr
high: .rept 4
      .byte 1, 0, 2, 4, 64, 8, 16, 32, 0, 0, 0, 0, 0, 0, 0, 0
      .endr
half: .byte 15
space: .byte 32
point: .byte '.'
w:    .byte 'w'

.text
.macro CLASSIFY i, a, b
    vmovdqu64 \a, [rdi + 64*\i]
    vpcmpeqb k5, \a, zmm28
    vpcmpeqb k6, \a, zmm27
    vpcmpeqb k7, \a, zmm26
    vpsrlw \b, \a, 4
    vpandq \b, \b, zmm31
    vpshufb \a, zmm29, \a       # nothing for bytes from 0x80
    vpshufb \b, zmm30, \b
    vptestmb k1, \a, \b
    kmovq rcx, k5               # spaces; r8: those of the 64 bytes before
    mov rax, rcx
    shld rax, r8, 1
    and rax, rcx
    mov r8, rcx
    kmovq rcx, k6               # the same for w, in r9
    mov r10, rcx
    shld r10, r9, 1
    mov r11, rcx
    shld r11, r9, 2
    mov r9, rcx
    and r10, r11
    kmovq rcx, k7
    and r10, rcx
    or rax, r10
    kmovq rcx, k1
    or rax, rcx
    mov [rdx + 8*\i], rax
.endm

.globl md_index_avx512
md_index_avx512:
    vmovdqa64 zmm29, [rip + low]
    vmovdqa64 zmm30, [rip + high]
    vpbroadcastb zmm31, [rip + half]
    vpbroadcastb zmm28, [rip + space]
    vpbroadcastb zmm27, [rip + w]
    vpbroadcastb zmm26, [rip + point]
    xor r8d, r8d
    xor r9d, r9d
1:  CLASSIFY 0, zmm16, zmm17
    CLASSIFY 1, zmm18, zmm19
    CLASSIFY 2, zmm20, zmm21
    CLASSIFY 3, zmm22, zmm23
    add rdi, 256
    add rdx, 32
    sub rsi, 256
    ja 1b
    ret

# size_t md_slug_avx512(const char *heading, size_t size, char *id)
#
# The id of a heading of at most 64 bytes, all at once: letters small, spaces to
# `-`, and no others than digits, `-` and `_`. Returns its size, or -1 when the
# heading has a tag, an entity or more than ASCII. Writes 64 bytes.
.macro ALL reg, char
    mov eax, \char
    vpbroadcastb \reg, eax
.endm
.globl md_slug_avx512
md_slug_avx512:
    mov rax, -1
    bzhi rcx, rax, rsi
    kmovq k1, rcx
    vmovdqu8 zmm16{k1}{z}, [rdi]
    vpmovb2m k2, zmm16
    ALL zmm17, '<'
    vpcmpeqb k3, zmm16, zmm17
    ALL zmm17, '&'
    vpcmpeqb k4, zmm16, zmm17
    korq k2, k2, k3
    kortestq k2, k4
    mov rax, -1
    jnz 1f
    ALL zmm18, 26
    ALL zmm20, 32
    ALL zmm17, 'A'
    vpsubb zmm19, zmm16, zmm17
    vpcmpltub k2, zmm19, zmm18
    vpaddb zmm16{k2}, zmm16, zmm20
    ALL zmm17, 'a'
    vpsubb zmm19, zmm16, zmm17
    vpcmpltub k2, zmm19, zmm18
    ALL zmm17, '0'
    ALL zmm18, 10
    vpsubb zmm19, zmm16, zmm17
    vpcmpltub k3, zmm19, zmm18
    ALL zmm17, '_'
    vpcmpeqb k4, zmm16, zmm17
    vpcmpeqb k5, zmm16, zmm20
    ALL zmm17, '-'
    vpcmpeqb k6, zmm16, zmm17
    vmovdqu8 zmm16{k5}, zmm17
    korq k2, k2, k3
    korq k4, k4, k5
    korq k2, k2, k6
    korq k2, k2, k4
    vpcompressb zmm16{k2}{z}, zmm16
    vmovdqu64 [rdx], zmm16
    kmovq rcx, k2
    popcnt rax, rcx
1:  ret
#endif
#if defined(__linux__)
.section .note.GNU-stack,"",@progbits
#endif
