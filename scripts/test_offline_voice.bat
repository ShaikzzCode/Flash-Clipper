@echo off
setlocal
cd /d "%~dp0.."
if not exist "voice_env\Scripts\python.exe" (
  echo Voice environment missing. Run setup_voice.bat first.
  pause
  exit /b 1
)
if not exist "voice-model-whisper\model.bin" (
  echo Whisper model missing. Run setup_voice.bat first.
  pause
  exit /b 1
)
echo Starting FAST local Whisper microphone test...
echo Speak one short sentence, then pause.
"voice_env\Scripts\python.exe" "scripts\voice_whisper.py"
pause
