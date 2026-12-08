@echo off
setlocal

echo Starting project setup...

:: 1. Copy .env.example to .env if it doesn't already exist
if not exist ".env" (
    echo Creating .env from .env.example...
    copy ".env.example" ".env" >nul
    if errorlevel 1 goto :error
) else (
    echo .env already exists, skipping copy.
)

:: 2. Install dependencies
echo Installing npm packages...
call npm install
if errorlevel 1 goto :error

:: 3. Start the database container and wait until it is healthy
echo Starting database container...
docker compose up --build -d --wait db
if errorlevel 1 goto :error

:: 4. Run database migrations, seeding, and fixtures
echo Deploying database migrations...
call npm run db:deploy
if errorlevel 1 goto :error

echo Seeding database...
call npm run db:seed
if errorlevel 1 goto :error

echo Loading dev fixtures...
call npm run dev:fixtures
if errorlevel 1 goto :error

:: 5. Start the development server
echo Starting dev server...
call npm run dev
if errorlevel 1 goto :error

goto :eof

:error
echo.
echo [ERROR] Setup failed at the step above. Exiting...
pause
exit /b 1
