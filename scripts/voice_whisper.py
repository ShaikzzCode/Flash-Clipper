import json
import os
import sys
import time
import queue
import traceback
from collections import deque
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_DIR = os.path.join(ROOT, 'voice-model-whisper')
SAMPLE_RATE = 16000


def emit(obj):
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + '\n')
        sys.stdout.flush()
    except Exception:
        pass


def rms(audio):
    if audio is None or len(audio) == 0:
        return 0.0
    x = audio.astype(np.float32) / 32768.0
    return float(np.sqrt(np.mean(x * x) + 1e-12))


def main():
    try:
        from faster_whisper import WhisperModel
        import sounddevice as sd
    except Exception as e:
        emit({'type':'error','code':'PYTHON_DEPENDENCY','message':'Offline Whisper packages are missing. Run setup_voice.bat first. Details: ' + str(e)})
        return 31

    try:
        model_path = MODEL_DIR
        # Support both the corrected flat model folder and older Hugging Face cache
        # layouts created by previous setup_voice.bat versions.
        if not os.path.isfile(os.path.join(model_path, 'model.bin')):
            candidates = []
            cache_root = os.path.join(model_path, 'models--Systran--faster-whisper-tiny', 'snapshots')
            if os.path.isdir(cache_root):
                for root, dirs, files in os.walk(cache_root):
                    if 'model.bin' in files:
                        candidates.append(root)
            if candidates:
                model_path = candidates[0]
        if not os.path.isfile(os.path.join(model_path, 'model.bin')):
            emit({'type':'error','code':'MODEL_MISSING','message':'Whisper model files are incomplete. Run setup_voice.bat again. Expected model.bin inside voice-model-whisper.'})
            return 32

        # CPU int8 keeps the app usable on normal Windows PCs without requiring CUDA.
        model = WhisperModel(
            model_path,
            device='cpu',
            compute_type='int8',
            cpu_threads=max(4, min(12, (os.cpu_count() or 4))),
            num_workers=1,
        )

        device = sd.query_devices(None, 'input')
        device_name = str(device.get('name', 'Default microphone'))
        emit({'type':'ready','engine':'whisper','offline':True,'device':device_name,'model':'tiny','language':'auto'})

        audio_q = queue.Queue(maxsize=100)

        def callback(indata, frames, time_info, status):
            try:
                audio_q.put_nowait(np.asarray(indata[:, 0], dtype=np.int16).copy())
            except queue.Full:
                try:
                    audio_q.get_nowait()
                    audio_q.put_nowait(np.asarray(indata[:, 0], dtype=np.int16).copy())
                except Exception:
                    pass
            except Exception:
                pass

        # Short blocks give responsive start/stop detection while Whisper handles
        # the actual multilingual transcription after the speaker pauses.
        with sd.InputStream(
            samplerate=SAMPLE_RATE,
            blocksize=400,
            device=None,
            dtype='int16',
            channels=1,
            callback=callback,
        ):
            buffer = []
            pre_roll = deque(maxlen=7)  # ~175 ms at 400-sample blocks; keeps first syllables
            speaking = False
            silence_blocks = 0
            speech_blocks = 0
            noise_floor = 0.006
            started_at = 0.0
            last_emit = 0.0

            while True:
                block = audio_q.get()
                level = rms(block)

                # Slowly learn the room's baseline while nobody is speaking.
                if not speaking:
                    noise_floor = min(0.03, (noise_floor * 0.97) + (level * 0.03))

                threshold = max(0.012, noise_floor * 2.4)

                if level >= threshold:
                    if not speaking:
                        speaking = True
                        started_at = time.time()
                        # Include a tiny pre-roll so Whisper does not lose the first
                        # consonant/word when the VAD threshold is crossed.
                        buffer = list(pre_roll)
                        speech_blocks = 0
                    silence_blocks = 0
                    speech_blocks += 1
                    buffer.append(block)
                elif speaking:
                    buffer.append(block)
                    silence_blocks += 1

                pre_roll.append(block)
                if not speaking:
                    continue

                elapsed = time.time() - started_at
                silence_seconds = silence_blocks * 400 / SAMPLE_RATE
                audio_seconds = sum(len(x) for x in buffer) / SAMPLE_RATE

                # Finish after a natural pause, or force a maximum utterance length.
                if (speech_blocks >= 2 and silence_seconds >= 0.22) or audio_seconds >= 3.0:
                    audio = np.concatenate(buffer).astype(np.float32) / 32768.0
                    speaking = False
                    buffer = []
                    silence_blocks = 0
                    speech_blocks = 0

                    if len(audio) < int(SAMPLE_RATE * 0.18):
                        continue

                    try:
                        # The prompt biases Whisper toward the actual Flash Clipper
                        # vocabulary without forcing English: it can still return Hindi.
                        prompt = (
                            'Flash Clipper desktop app voice command. Speak naturally in Indian English, Hindi, or Hinglish. '
                            'Exact vocabulary may include Flash, thats it Flash, stop selection, start selection, '
                            'next, back, previous, select, image, photo, clip, fill, smart clip, smart fill, '
                            'smart object, 1x, 1.1x, 1.2x, 1.5x, 2x, scale, left, right, left side, right side, '
                            'layout, box, boxes, one, two, three, four, five, six, seven, eight, nine, '
                            'rapid file banao, premium file banao, half file banao, move, not move, used, not used, '
                            'undo, redo, DPI, guides. Preserve numbers and the words left/right/clip/fill exactly.'
                        )
                        segments, info = model.transcribe(
                            audio,
                            beam_size=1,
                            best_of=1,
                            patience=1,
                            temperature=0.0,
                            condition_on_previous_text=False,
                            vad_filter=False,
                            initial_prompt=prompt,
                            language=None,
                            task='transcribe',
                            without_timestamps=True,
                        )
                        text = ' '.join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
                        text = ' '.join(text.split())
                        if text:
                            conf = 0.0
                            try:
                                vals = [float(getattr(seg, 'avg_logprob', -2.0)) for seg in segments]
                                if vals:
                                    conf = max(0.0, min(1.0, sum(vals) / len(vals) + 1.0))
                            except Exception:
                                conf = 0.0
                            emit({'type':'transcript','text':text,'confidence':conf,'final':True,'language':getattr(info,'language',None)})
                    except Exception as e:
                        emit({'type':'error','code':'TRANSCRIBE','message':str(e)})

    except KeyboardInterrupt:
        return 0
    except Exception as e:
        emit({'type':'error','code':'VOICE_RUNTIME','message':str(e),'trace':traceback.format_exc(limit=4)})
        return 33


if __name__ == '__main__':
    raise SystemExit(main())
