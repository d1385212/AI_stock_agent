@echo off
chcp 65001 > nul
title AI 台股分析儀表板伺服器
echo ===================================================
echo   AI 台股分析儀表板 - 本地伺服器啟動中
echo ===================================================
echo.
echo 正在為您開啟瀏覽器...
echo (請勿關閉此黑色的視窗，否則網頁將無法取得即時資料)
echo.

:: 延遲 1 秒後開啟瀏覽器
start "" "http://localhost:8000"

:: 啟動 Python 伺服器
python server.py

pause
