cmake_minimum_required(VERSION 3.22)
project(nessie_memtrim LANGUAGES C)

add_library(nessie_memtrim SHARED memtrim.c)
target_compile_options(nessie_memtrim PRIVATE -Os -fvisibility=hidden)
target_link_options(nessie_memtrim PRIVATE -Wl,--gc-sections -Wl,-z,max-page-size=16384)
target_link_libraries(nessie_memtrim dl)
