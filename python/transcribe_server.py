import sys
import os
import json
import time

from faster_whisper import WhisperModel

# 環境変数で調整可能（未指定ならCPUでバランスの良いsmall.enを使用）
MODEL_SIZE = os.environ.get("WHISPER_MODEL", "small.en")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")  # "cuda" にするとNVIDIA GPUを利用
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")  # cpu向けの軽量量子化
BEAM_SIZE = int(os.environ.get("WHISPER_BEAM_SIZE", "5"))  # 小さいほど速いが精度が落ちる(1で貪欲探索)
# 0だとctranslate2が自動判断。重い場合は物理コア数程度を明示指定すると改善することがある
CPU_THREADS = int(os.environ.get("WHISPER_CPU_THREADS", "0"))


def main():
    # 標準エラー出力にログ（標準出力はJSON応答専用にするため）
    print(
        f"[whisper] loading model={MODEL_SIZE} device={DEVICE} beam_size={BEAM_SIZE} cpu_threads={CPU_THREADS}",
        file=sys.stderr,
        flush=True,
    )
    model = WhisperModel(
        MODEL_SIZE,
        device=DEVICE,
        compute_type=COMPUTE_TYPE,
        cpu_threads=CPU_THREADS,
    )
    print(json.dumps({"ready": True}), flush=True)
    print("[whisper] ready", file=sys.stderr, flush=True)

    for line in sys.stdin:
        file_path = line.strip()
        if not file_path:
            continue
        try:
            start = time.monotonic()
            segments, _info = model.transcribe(
                file_path,
                language="en",
                beam_size=BEAM_SIZE,
                vad_filter=True,  # 無音区間を除去し、無音チャンクでの誤認識(幻聴)を抑える
            )
            text = "".join(seg.text for seg in segments).strip()
            elapsed = time.monotonic() - start
            # 処理時間をログに出す。5秒チャンクに対して常時5秒を超えていたら処理落ちのサイン
            print(f"[whisper] chunk processed in {elapsed:.2f}s", file=sys.stderr, flush=True)
            print(json.dumps({"text": text, "error": None}), flush=True)
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"text": "", "error": str(e)}), flush=True)


if __name__ == "__main__":
    main()
