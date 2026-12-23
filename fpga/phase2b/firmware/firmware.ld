ENTRY(_start)
MEMORY { DDR (rwx) : ORIGIN = 0x80000000, LENGTH = 256M }
SECTIONS {
    .vectors : { KEEP(*(.vectors)) } > DDR
    .text : { *(.text .text.*) *(.init) *(.fini) } > DDR
    .rodata : { *(.rodata .rodata.*) } > DDR
    .sdata2 : { _SDA2_BASE_ = . + 0x8000; *(.sdata2 .sdata2.*) *(.sbss2 .sbss2.*) } > DDR
    .data : { *(.data .data.*) *(.ctors*) *(.dtors*) *(.init_array*) *(.fini_array*) } > DDR
    .sdata : { _SDA_BASE_ = . + 0x8000; *(.sdata .sdata.*) } > DDR
    .bss (NOLOAD) : {
        . = ALIGN(4); __bss_start = .;
        *(.sbss .sbss.*) *(.bss .bss.*) *(COMMON)
        . = ALIGN(4); __bss_end = .;
    } > DDR
    . = ALIGN(16);
    __heap_start = .;
    __stack_top = 0x8ff00000;
    /DISCARD/ : { *(.comment) *(.note*) }
}
