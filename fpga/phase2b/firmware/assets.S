    .section .rodata
    .balign 4
    .global model_js, model_js_end
model_js:
    .incbin "model.js"
model_js_end:
    .byte 0
    .balign 4
    .global initial_state, initial_state_end
initial_state:
    .incbin "initial_state.bin"
initial_state_end:
    .balign 4
    .global atlas_bin, atlas_bin_end
atlas_bin:
    .incbin "atlas.bin"
atlas_bin_end:
