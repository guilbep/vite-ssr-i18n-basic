# void md_index_avx2(const char *text, size_t size, uint64_t *bits)
#
# As md_index_avx512 (see there), for processors with AVX2: 64 bytes a step.
#if defined(__x86_64__)
.intel_syntax noprefix
.section .rodata
.align 32
low2:  .rept 2
       .byte 1|16|64, 2, 2, 0, 0, 0, 2, 0, 0, 1, 1|2|4, 8, 4|8|32, 1|8, 4|32, 8
       .endr
high2: .rept 2
       .byte 1, 0, 2, 4, 64, 8, 16, 32, 0, 0, 0, 0, 0, 0, 0, 0
       .endr
half2:  .byte 15
space2: .byte 32
point2: .byte '.'
w2:     .byte 'w'

.text
# rcx: a bit for each of the 64 bytes that equal \with. Uses rax.
.macro EQUAL with
    vpcmpeqb ymm4, ymm0, \with
    vpcmpeqb ymm5, ymm1, \with
    vpmovmskb ecx, ymm4
    vpmovmskb eax, ymm5
    shl rax, 32
    or rcx, rax
.endm
.globl md_index_avx2
md_index_avx2:
    push rbx
    vmovdqa ymm15, [rip + low2]
    vmovdqa ymm14, [rip + high2]
    vpbroadcastb ymm13, [rip + half2]
    vpbroadcastb ymm12, [rip + space2]
    vpbroadcastb ymm11, [rip + w2]
    vpbroadcastb ymm10, [rip + point2]
    vpxor xmm9, xmm9, xmm9
    xor r8d, r8d
    xor r9d, r9d
1:  vmovdqu ymm0, [rdi]
    vmovdqu ymm1, [rdi + 32]
    # Spaces after spaces
    EQUAL ymm12
    mov rbx, rcx                # the result
    shld rbx, r8, 1
    and rbx, rcx
    mov r8, rcx
    # The point of `www.`
    EQUAL ymm11
    mov r10, rcx
    shld r10, r9, 1
    mov r11, rcx
    shld r11, r9, 2
    mov r9, rcx
    and r10, r11
    jz 2f
    EQUAL ymm10
    and r10, rcx
    or rbx, r10
2:  # The others, by their halves: here a zero means no
    vpsrlw ymm2, ymm0, 4
    vpsrlw ymm3, ymm1, 4
    vpand ymm2, ymm2, ymm13
    vpand ymm3, ymm3, ymm13
    vpshufb ymm0, ymm15, ymm0
    vpshufb ymm1, ymm15, ymm1
    vpshufb ymm2, ymm14, ymm2
    vpshufb ymm3, ymm14, ymm3
    vpand ymm0, ymm0, ymm2
    vpand ymm1, ymm1, ymm3
    vpcmpeqb ymm0, ymm0, ymm9
    vpcmpeqb ymm1, ymm1, ymm9
    vpmovmskb ecx, ymm0
    vpmovmskb eax, ymm1
    shl rax, 32
    or rcx, rax
    not rcx
    or rbx, rcx
    mov [rdx], rbx
    add rdi, 64
    add rdx, 8
    sub rsi, 64
    ja 1b
    vzeroupper
    pop rbx
    ret
#endif
#if defined(__linux__)
.section .note.GNU-stack,"",@progbits
#endif
