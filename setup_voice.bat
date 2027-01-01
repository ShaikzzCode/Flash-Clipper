@echo off
setlocal EnableExtensions EnableDelayedExpansion

title Flash Clipper - Offline Voice Setup

REM ============================================================
REM Flash Clipper Offline Voice Setup
REM ============================================================

set "VOICE_ROOT=%FLASH_CLIPPER_DATA%"

if not defined VOICE_ROOT (
    set "VOICE_ROOT=%LOCALAPPDATA%\Flash Clipper\voice"
)

set "VENV=%VOICE_ROOT%\voice_env"
set "MODEL=%VOICE_ROOT%\voice-model-whisper"
set "SCRIPTS=%VOICE_ROOT%\scripts"
set "REQUIREMENTS=%SCRIPTS%\requirements-voice.txt"

if not exist "%VOICE_ROOT%" (
    mkdir "%VOICE_ROOT%"
)

if not exist "%SCRIPTS%" (
    mkdir "%SCRIPTS%"
)

echo.
echo ============================================================
echo        FLASH CLIPPER - OFFLINE VOICE SETUP
echo ============================================================
echo.
echo Voice root:
echo %VOICE_ROOT%
echo.


REM ============================================================
REM FIND PYTHON
REM ============================================================

echo [CHECK] Searching for Python 3...
echo.

set "PYTHON_EXE="


REM ------------------------------------------------------------
REM Try Python Launcher
REM ------------------------------------------------------------

where py >nul 2>nul

if not errorlevel 1 (

    echo [OK] Python Launcher detected.
    echo.

    for /f "delims=" %%P in ('py -3 -c "import sys; print(sys.executable)"') do (
        set "PYTHON_EXE=%%P"
    )
)


REM ------------------------------------------------------------
REM If py launcher failed, try normal python command
REM ------------------------------------------------------------

if not defined PYTHON_EXE (

    where python >nul 2>nul

    if not errorlevel 1 (

        echo [OK] Python command detected.
        echo.

        for /f "delims=" %%P in ('python -c "import sys; print(sys.executable)"') do (
            set "PYTHON_EXE=%%P"
        )
    )
)


REM ============================================================
REM PYTHON NOT FOUND
REM ============================================================

if not defined PYTHON_EXE (

    echo.
    echo ============================================================
    echo [ERROR] Python 3 was not found.
    echo ============================================================
    echo.
    echo Install Python 3.10 / 3.11 / 3.12 for Windows.
    echo.
    echo Make sure Python is added to PATH.
    echo.

    pause
    exit /b 10
)


REM ============================================================
REM VERIFY PYTHON PATH
REM ============================================================

echo [OK] Python executable:
echo %PYTHON_EXE%
echo.

if not exist "%PYTHON_EXE%" (

    echo.
    echo ============================================================
    echo [ERROR] Python executable path does not exist.
    echo ============================================================
    echo.
    echo %PYTHON_EXE%
    echo.

    pause
    exit /b 10
)


echo [CHECK] Testing Python...
echo.

"%PYTHON_EXE%" --version

if errorlevel 1 (

    echo.
    echo ============================================================
    echo [ERROR] Python could not be executed.
    echo ============================================================
    echo.

    pause
    exit /b 10
)

echo.
echo [OK] Python is working.
echo.


REM ============================================================
REM CHECK REQUIREMENTS
REM ============================================================

echo [CHECK] Checking voice requirements file...
echo.

if not exist "%REQUIREMENTS%" (

    echo.
    echo ============================================================
    echo [ERROR] requirements-voice.txt was not found.
    echo ============================================================
    echo.
    echo Expected:
    echo %REQUIREMENTS%
    echo.

    pause
    exit /b 16
)

echo [OK] Voice requirements file found.
echo.


REM ============================================================
REM CREATE VIRTUAL ENVIRONMENT
REM ============================================================

if not exist "%VENV%\Scripts\python.exe" (

    echo.
    echo ============================================================
    echo [1/3] Creating Flash Clipper voice environment...
    echo ============================================================
    echo.

    echo Voice environment:
    echo %VENV%
    echo.

    echo Running Python:
    echo "%PYTHON_EXE%" -m venv "%VENV%"
    echo.

    "%PYTHON_EXE%" -m venv "%VENV%"

    if errorlevel 1 (

        echo.
        echo ============================================================
        echo [ERROR] Python virtual environment creation failed.
        echo ============================================================
        echo.
        echo Python:
        echo %PYTHON_EXE%
        echo.
        echo VENV:
        echo %VENV%
        echo.

        pause
        exit /b 11
    )

    echo.
    echo [OK] Python virtual environment command completed.
    echo.

) else (

    echo.
    echo [OK] Existing Flash Clipper voice environment found.
    echo.
)


REM ============================================================
REM VERIFY VENV PYTHON
REM ============================================================

set "VEPY=%VENV%\Scripts\python.exe"

echo [CHECK] Checking voice environment Python...
echo.

echo Expected:
echo %VEPY%
echo.

if not exist "%VEPY%" (

    echo.
    echo ============================================================
    echo [ERROR] Voice Python executable was not created.
    echo ============================================================
    echo.
    echo %VEPY%
    echo.

    pause
    exit /b 17
)


echo [OK] Voice Python environment ready.
echo %VEPY%
echo.


REM ============================================================
REM TEST VENV PYTHON
REM ============================================================

echo [CHECK] Testing voice environment Python...
echo.

"%VEPY%" --version

if errorlevel 1 (

    echo.
    echo ============================================================
    echo [ERROR] Voice environment Python cannot be executed.
    echo ============================================================
    echo.

    pause
    exit /b 17
)

echo.
echo [OK] Voice environment Python is working.
echo.


REM ============================================================
REM UPGRADE PIP
REM ============================================================

echo.
echo ============================================================
echo [2/3] Preparing offline Whisper voice engine...
echo ============================================================
echo.

echo [1/2] Upgrading pip...
echo.

"%VEPY%" -m pip install ^
    --disable-pip-version-check ^
    --upgrade pip

if errorlevel 1 (

    echo.
    echo ============================================================
    echo [ERROR] pip upgrade failed.
    echo ============================================================
    echo.

    pause
    exit /b 12
)

echo.
echo [OK] pip upgrade completed.
echo.


REM ============================================================
REM INSTALL REQUIREMENTS
REM ============================================================

echo.
echo [2/2] Installing faster-whisper and required packages...
echo.

echo Requirements:
echo %REQUIREMENTS%
echo.

"%VEPY%" -m pip install ^
    --disable-pip-version-check ^
    -r "%REQUIREMENTS%"

if errorlevel 1 (

    echo.
    echo ============================================================
    echo [ERROR] Voice engine installation failed.
    echo ============================================================
    echo.

    pause
    exit /b 13
)

echo.
echo [OK] Voice engine packages installed.
echo.


REM ============================================================
REM DOWNLOAD WHISPER MODEL
REM ============================================================

echo.
echo ============================================================
echo [3/3] Preparing FAST multilingual Whisper Tiny model...
echo ============================================================
echo.

echo The first installation may take some time.
echo The model is downloaded only once.
echo.

echo Model folder:
echo %MODEL%
echo.


if not exist "%MODEL%\model.bin" (

    echo [CHECK] Whisper model not found.
    echo.

    if exist "%MODEL%" (
        echo Removing incomplete model folder...
        rmdir /s /q "%MODEL%"
    )

    mkdir "%MODEL%"

    if errorlevel 1 (

        echo.
        echo ============================================================
        echo [ERROR] Could not create Whisper model folder.
        echo ============================================================
        echo.

        pause
        exit /b 18
    )

    echo.
    echo [OK] Model folder created.
    echo.

    echo ============================================================
    echo Downloading:
    echo Systran/faster-whisper-tiny
    echo ============================================================
    echo.

    echo Please wait...
    echo.

    "%VEPY%" -c "from huggingface_hub import snapshot_download; snapshot_download(repo_id='Systran/faster-whisper-tiny', local_dir=r'%MODEL%', local_dir_use_symlinks=False)"

    if errorlevel 1 (

        echo.
        echo ============================================================
        echo [ERROR] Whisper Tiny model download failed.
        echo ============================================================
        echo.

        pause
        exit /b 14
    )

) else (

    echo [OK] Whisper Tiny model already exists.
    echo Skipping download.
    echo.
)


REM ============================================================
REM VERIFY MODEL
REM ============================================================

echo.
echo [CHECK] Verifying Whisper model...
echo.

if not exist "%MODEL%\model.bin" (

    echo.
    echo ============================================================
    echo [ERROR] Whisper model was not found after download.
    echo ============================================================
    echo.
    echo Expected:
    echo %MODEL%\model.bin
    echo.

    pause
    exit /b 15
)

echo [OK] Whisper model found.
echo %MODEL%\model.bin
echo.


REM ============================================================
REM READY MARKER
REM ============================================================

>"%MODEL%\.tiny.ready" echo ready


REM ============================================================
REM FINAL VERIFICATION
REM ============================================================

echo.
echo [CHECK] Performing final voice installation verification...
echo.

if not exist "%VEPY%" (

    echo [ERROR] Final verification failed: Python missing.
    echo.

    pause
    exit /b 20
)

if not exist "%MODEL%\model.bin" (

    echo [ERROR] Final verification failed: Whisper model missing.
    echo.

    pause
    exit /b 21
)

if not exist "%REQUIREMENTS%" (

    echo [ERROR] Final verification failed: requirements missing.
    echo.

    pause
    exit /b 22
)

echo [OK] Final verification passed.
echo.


REM ============================================================
REM COMPLETE
REM ============================================================

echo.
echo ============================================================
echo       FLASH CLIPPER VOICE SETUP COMPLETE
echo ============================================================
echo.
echo Python:
echo %VEPY%
echo.
echo Whisper model:
echo %MODEL%
echo.
echo Voice runtime:
echo %VOICE_ROOT%
echo.
echo Offline voice installation is ready.
echo.
echo Return to Flash Clipper and press Mic again.
echo.
echo ============================================================
echo.

exit /b 0