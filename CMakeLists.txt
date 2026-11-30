cmake_minimum_required(VERSION 3.15)
project(CollabPad VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Core library for CollabPad (header-only interface library)
add_library(collabpad_core INTERFACE)
target_include_directories(collabpad_core INTERFACE
    ${CMAKE_CURRENT_SOURCE_DIR}/core/include
)

# Phase 1 terminal demo (unchanged)
add_executable(collabpad_demo core/tests/phase1_demo.cpp)
target_link_libraries(collabpad_demo PRIVATE collabpad_core)

# Phase 2 terminal demo (unchanged)
add_executable(collabpad_phase2_demo core/tests/phase2_demo.cpp)
target_link_libraries(collabpad_phase2_demo PRIVATE collabpad_core)

# Phase 6 terminal demo (RGA Deletion & Tombstone Tracking)
add_executable(collabpad_phase6_demo core/tests/phase6_demo.cpp)
target_link_libraries(collabpad_phase6_demo PRIVATE collabpad_core)

# The real-time WebSocket server is the Python app in server_py/
# (python server_py/main.py [port] [dataDir]).

# Optional WebAssembly target when configured with emcmake
if(EMSCRIPTEN)
    add_executable(collabpad_wasm wasm/bindings.cpp)
    target_link_libraries(collabpad_wasm PRIVATE collabpad_core)
    set_target_properties(collabpad_wasm PROPERTIES
        LINK_FLAGS "--bind -s MODULARIZE=1 -s EXPORT_NAME=CollabPadWasm -s ALLOW_MEMORY_GROWTH=1"
    )
endif()
