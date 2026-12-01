#!/bin/sh
# Speech-to-text for voice messages (docs/TELEGRAM.md, "Voice messages"): builds whisper.cpp and fetches its model into
# the office's voice folder, where the server looks for them (`<data dir>/voice/whisper-cli`, `<data dir>/voice/model.bin`).
# Everything runs on this machine: no audio leaves it. Run it on the machine the office runs on:
#   sh scripts/setup-voice.sh [voice folder]       (default: ~/.orchestrator-office/server/voice)
# Needs git, cmake, a C++ compiler and ffmpeg. Model: large-v3-turbo-q8_0 (0.9 GB), good with Serbian; another with
# WHISPER_MODEL=<name> (e.g. large-v3-turbo, unquantized: no better, slower to load; small: faster, much worse).
set -eu
DIR="${1:-$HOME/.orchestrator-office/server/voice}"
TAG="${WHISPER_TAG:-v1.7.5}"
MODEL="${WHISPER_MODEL:-large-v3-turbo-q8_0}"
command -v ffmpeg >/dev/null || { echo "ffmpeg is missing (apt install ffmpeg / brew install ffmpeg)"; exit 1; }
mkdir -p "$DIR"
SRC="$DIR/whisper.cpp"
if [ ! -d "$SRC/.git" ]; then git clone --depth 1 --branch "$TAG" https://github.com/ggml-org/whisper.cpp.git "$SRC"; fi
cmake -S "$SRC" -B "$SRC/build" -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF >/dev/null
cmake --build "$SRC/build" --config Release -j "$(nproc 2>/dev/null || sysctl -n hw.ncpu)" --target whisper-cli >/dev/null
cp "$SRC/build/bin/whisper-cli" "$DIR/whisper-cli.new" && mv "$DIR/whisper-cli.new" "$DIR/whisper-cli"
if [ ! -s "$DIR/model.bin" ] || [ -n "${WHISPER_MODEL:-}" ]; then
  curl -fL --retry 3 -o "$DIR/model.bin.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
  mv "$DIR/model.bin.part" "$DIR/model.bin"
fi
echo "Voice ready in $DIR ($("$DIR/whisper-cli" --help 2>&1 | head -1 | cut -c1-60))"
