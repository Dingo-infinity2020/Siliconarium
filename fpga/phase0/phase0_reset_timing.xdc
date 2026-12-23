# The video reset is asserted asynchronously and released through four ASYNC_REG
# flip-flops. Recovery/removal at their asynchronous PRE inputs is not a
# synchronous timing relationship. Keep their D inputs and all downstream
# synchronous paths timed, including pixel-to-serializer paths.
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *video/video_reset_sync_reg*/PRE}]
