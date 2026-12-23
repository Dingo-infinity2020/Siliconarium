    .section .vectors, "ax"
    .global _start
_start:
    bri start
    .org 0x8
    bri halt
    .org 0x10
    bri halt
    .org 0x20
    bri halt

    .text
start:
    addik r1,r0,__stack_top
    addik r2,r0,_SDA2_BASE_
    addik r13,r0,_SDA_BASE_
    msrset r0,0xa0
    addik r3,r0,__bss_start
    addik r4,r0,__bss_end
clear_bss:
    cmpu r5,r3,r4
    blei r5,bss_done
    swi r0,r3,0
    addik r3,r3,4
    bri clear_bss
bss_done:
    brlid r15,main
    nop
halt:
    bri halt
    nop
