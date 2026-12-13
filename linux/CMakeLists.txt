cmake_minimum_required(VERSION 3.16)
project(paper VERSION 0.4.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
if(NOT PAPER_VERSION)
  set(PAPER_VERSION ${PROJECT_VERSION})
endif()
# Installed command name. Distro packages use paper-editor: libpaper (cups,
# ghostscript) already owns /usr/bin/paper.
set(PAPER_BIN_NAME paper CACHE STRING "name of the installed paper command")

find_package(PkgConfig REQUIRED)
pkg_check_modules(DEPS REQUIRED IMPORTED_TARGET gtk4>=4.10 webkitgtk-6.0)
find_package(nlohmann_json 3 REQUIRED)

add_executable(paper
  src/core.cpp src/platform.cpp src/web.cpp src/exporter.cpp
  src/editor_window.cpp src/preview_window.cpp src/app.cpp src/main.cpp)
target_compile_definitions(paper PRIVATE PAPER_VERSION="${PAPER_VERSION}")
target_compile_options(paper PRIVATE -Wall -Wno-missing-field-initializers)
target_link_libraries(paper PRIVATE PkgConfig::DEPS nlohmann_json::nlohmann_json)

# Page test runner: tests/page.test.js in WebKitGTK (tests/run.sh --webkit)
add_executable(paper-webkit-run tests/webkit-run.cpp)
target_link_libraries(paper-webkit-run PRIVATE PkgConfig::DEPS)

# share/paper holds what Paper.app keeps in Contents/Resources
set(SHARE ${CMAKE_INSTALL_PREFIX}/share/paper)
install(PROGRAMS $<TARGET_FILE:paper> DESTINATION bin RENAME ${PAPER_BIN_NAME})
install(DIRECTORY ../web ../config DESTINATION share/paper)
install(DIRECTORY ../plugins DESTINATION share/paper USE_SOURCE_PERMISSIONS)
install(FILES keys.js DESTINATION share/paper/linux)
configure_file(io.github.c4pt0r.Paper.desktop.in io.github.c4pt0r.Paper.desktop @ONLY)
install(FILES ${CMAKE_CURRENT_BINARY_DIR}/io.github.c4pt0r.Paper.desktop DESTINATION share/applications)
install(FILES ../assets/icon.svg DESTINATION share/icons/hicolor/scalable/apps RENAME io.github.c4pt0r.Paper.svg)
