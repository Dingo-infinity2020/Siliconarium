# Run once after JTAG bitstream programming. The ELF executes from board DDR3.
set root [file normalize [file join [file dirname [info script]] ../..]]
set elf [file join $root build phase2b firmware siliconarium.elf]
if {![file exists $elf]} {error "Build the Phase 2B firmware first."}
connect
puts [targets]
targets -set -filter {name =~ "MicroBlaze #*"}
rst -processor
foreach {address word} {0x81000000 0x55AA33CC 0x82000000 0xA55AC33C 0x88000000 0x10203040 0x8E000000 0xFEDCBA98} {
    mwr $address $word
    set actual [lindex [mrd -value $address] 0]
    if {[expr {wide($actual) & 0xffffffff}] != [expr {wide($word) & 0xffffffff}]} {
        error "DDR3 check failed at $address: $actual"
    }
    puts "DDR3 $address PASS $actual"
}
dow $elf
con
puts "MicroBlaze firmware running from DDR3."
disconnect
