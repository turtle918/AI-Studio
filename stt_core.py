
import os
os.environ["HF_ENDPOINT"] = "https://hf-mirror.com"
import sys
sys.stdout.reconfigure(encoding='utf-8')
try:
    from faster_whisper import WhisperModel
    model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=8)
    segments, _ = model.transcribe(r"D:/OneDrive/Desktop/ai-brain/input.wav")
    text = "".join([s.text for s in segments])
    print(text.strip())
except Exception as e:
    print("ERROR: " + str(e))
  