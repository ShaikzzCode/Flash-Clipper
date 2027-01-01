import json
import os
import sys
import queue
import traceback

MODEL_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'voice-model')


def emit(obj):
    try:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + '\n')
        sys.stdout.flush()
    except Exception:
        pass


def main():
    try:
        from vosk import Model, KaldiRecognizer, SetLogLevel
        import sounddevice as sd
    except Exception as e:
        emit({'type': 'error', 'code': 'PYTHON_DEPENDENCY', 'message': 'Offline voice Python packages are missing. Run setup_voice.bat first. Details: ' + str(e)})
        return 31

    try:
        SetLogLevel(-1)
        if not os.path.isdir(MODEL_DIR):
            emit({'type': 'error', 'code': 'MODEL_MISSING', 'message': 'Offline voice model is missing. Run setup_voice.bat to download the local speech model.'})
            return 32

        model = Model(MODEL_DIR)
        device = sd.query_devices(None, 'input')
        samplerate = float(device.get('default_samplerate') or 16000)
        if samplerate < 8000:
            samplerate = 16000

        # Keep recognition command-focused. This makes the small offline model
        # much more reliable for Flash Clipper commands than unrestricted dictation.
        phrases = [
            # Wake / activation
            'flash', 'hey flash', 'hey dude', 'activate flash', 'activate name',
            'flash start selection', 'flash selection start', 'flash selection start karo',
            'flash clip selection start', 'flash clip selection start karo', 'flash fill selection start', 'flash fill selection start karo',
            'flash next', 'flash back', 'flash previous', 'flash select', 'flash clip', 'flash fill',
            'flash ek new rapid file banao', 'flash new rapid file',
            'flash left me one layout banao', 'flash left me two layout banao', 'flash left me three layout banao',
            'flash right me one layout banao', 'flash right me two layout banao', 'flash right me three layout banao',
            # New Rapid file
            'new rapid file', 'rapid file banao', 'rapid new file', 'ek new rapid file banao',
            'new rapid file banao', 'rapid file banao', 'rapid wala file banao',
            # Layout builder
            'left me one layout banao', 'left me two layout banao', 'left me three layout banao',
            'left me four layout banao', 'left me five layout banao', 'left me six layout banao',
            'left me seven layout banao', 'left me eight layout banao', 'left me nine layout banao',
            'right me one layout banao', 'right me two layout banao', 'right me three layout banao',
            'right me four layout banao', 'right me five layout banao', 'right me six layout banao',
            'right me seven layout banao', 'right me eight layout banao', 'right me nine layout banao',
            'left me one boxes banao', 'left me two boxes banao', 'left me three boxes banao',
            'left me four boxes banao', 'left me five boxes banao', 'left me six boxes banao',
            'left me seven boxes banao', 'left me eight boxes banao', 'left me nine boxes banao',
            'right me one boxes banao', 'right me two boxes banao', 'right me three boxes banao',
            'right me four boxes banao', 'right me five boxes banao', 'right me six boxes banao',
            'right me seven boxes banao', 'right me eight boxes banao', 'right me nine boxes banao',
            'left layout one', 'left layout two', 'left layout three', 'left layout four', 'left layout five',
            'right layout one', 'right layout two', 'right layout three', 'right layout four', 'right layout five',
            # Selection mode
            'start selection', 'selection start', 'selection start karo', 'select start',
            'start selection karo', 'selection shuru karo', 'images selection start karo',
            'next', 'next image', 'next photo', 'next image karo', 'aage', 'aage jao',
            'back', 'previous', 'previous image', 'previous photo', 'prev', 'peeche', 'pichla',
            'select', 'select it', 'select karo', 'isko select karo', 'choose', 'choose it',
            'stop selection', 'cancel selection', 'exit selection',
            # Actions
            'clip', 'clip karo', 'clip photos', 'photos clip karo',
            'fill', 'fill karo', 'fill photos', 'photos fill karo',
            # Other app commands
            'refresh', 'refresh images', 'images ko refresh karo',
            'move to used', 'used me move kardo', 'move in used',
            'move to not used', 'not used me move kardo', 'move in not used',
            'mark used', 'mark as used', 'used mark karo', 'mark unused', 'mark as unused', 'unused mark karo',
            'swap', 'swap photos', 'badlo', 'swap karo', 'swap kardo', 'undo', 'redo',
            'convert to auto sheet', 'auto sheet banao',
            # numbers / image numbers
            'zero','one','two','three','four','five','six','seven','eight','nine','ten',
            'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty',
            'twenty one','twenty two','twenty three','twenty four','twenty five','twenty six','twenty seven','twenty eight','twenty nine','thirty',
            'image one','image two','image three','image four','image five','image six','image seven','image eight','image nine','image ten',
            'image eleven','image twelve','image thirteen','image fourteen','image fifteen','image sixteen','image seventeen','image eighteen','image nineteen','image twenty',
            'one two','one three','one four','one five','two three','two four','two five','three four','three five','four five',
            'one two three','one three five','two four six','one two three four five',
        ]
        grammar = json.dumps(phrases + ['[unk]'])
        recognizer = KaldiRecognizer(model, samplerate, grammar)
        recognizer.SetWords(True)

        emit({'type': 'ready', 'engine': 'vosk', 'offline': True, 'samplerate': samplerate, 'device': str(device.get('name', 'default microphone'))})

        audio_q = queue.Queue(maxsize=20)

        def callback(indata, frames, time_info, status):
            if status:
                # Status is informational; do not kill recognition for normal overrun messages.
                pass
            try:
                audio_q.put_nowait(bytes(indata))
            except queue.Full:
                try:
                    audio_q.get_nowait()
                    audio_q.put_nowait(bytes(indata))
                except Exception:
                    pass

        with sd.RawInputStream(
            samplerate=samplerate,
            blocksize=4000,
            device=None,
            dtype='int16',
            channels=1,
            callback=callback,
        ):
            while True:
                data = audio_q.get()
                if recognizer.AcceptWaveform(data):
                    result = json.loads(recognizer.Result() or '{}')
                    text = (result.get('text') or '').strip()
                    if text:
                        emit({'type': 'transcript', 'text': text, 'confidence': 1.0, 'final': True})
                else:
                    partial = json.loads(recognizer.PartialResult() or '{}')
                    p = (partial.get('partial') or '').strip()
                    if p:
                        emit({'type': 'partial', 'text': p})
    except KeyboardInterrupt:
        return 0
    except Exception as e:
        emit({'type': 'error', 'code': 'VOICE_RUNTIME', 'message': str(e), 'trace': traceback.format_exc(limit=3)})
        return 33


if __name__ == '__main__':
    raise SystemExit(main())
