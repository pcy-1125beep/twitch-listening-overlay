require('dotenv').config();
const { app, BrowserWindow, session, desktopCapturer, ipcMain, globalShortcut } = require('electron');
const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const os = require('os');
const fs = require('fs');
const https = require('https');

let mainWindow;
let clickThrough = false;

// ---- ウィンドウ ----
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 160,
    x: 100,
    y: 100,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // getDisplayMedia({audio:true}) 呼び出し時に、画面共有ダイアログの代わりに
  // システム音声(ループバック)を許可するハンドラ
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      callback({ video: sources[0], audio: 'loopback' });
    });
  }, { useSystemPicker: false });
}

app.whenReady().then(() => {
  createWindow();
  startPythonProcess();

  // Ctrl+Alt+T でクリックスルー(マウス操作の透過)を切り替え
  globalShortcut.register('CommandOrControl+Alt+T', () => {
    clickThrough = !clickThrough;
    mainWindow.setIgnoreMouseEvents(clickThrough, { forward: true });
    mainWindow.webContents.send('click-through-changed', clickThrough);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (pyProcess) pyProcess.kill();
});

// ---- faster-whisper (Python) プロセス管理 ----
// ローカルのPythonを常駐させ、1行=1音声ファイルパスをstdinに送り、
// stdoutからJSON1行(文字起こし結果)を受け取るシンプルなプロトコル。
let pyProcess = null;
let pyReady = false;
let pyReadyWaiters = [];
let pendingResolve = null;
let pendingReject = null;
let requestQueue = Promise.resolve();

function startPythonProcess() {
  const pythonBin = process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
  const scriptPath = path.join(__dirname, 'python', 'transcribe_server.py');

  pyProcess = spawn(pythonBin, [scriptPath], {
    cwd: __dirname,
    env: process.env,
  });

  const rl = readline.createInterface({ input: pyProcess.stdout });
  rl.on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // JSONでない行(想定外の出力)は無視
    }
    if (msg.ready) {
      pyReady = true;
      pyReadyWaiters.forEach((resolve) => resolve());
      pyReadyWaiters = [];
      return;
    }
    if (pendingResolve) {
      if (msg.error) {
        pendingReject(new Error(msg.error));
      } else {
        pendingResolve(msg.text || '');
      }
      pendingResolve = null;
      pendingReject = null;
    }
  });

  pyProcess.stderr.on('data', (d) => {
    console.error('[python]', d.toString().trim());
  });

  pyProcess.on('error', (err) => {
    console.error('Pythonプロセスの起動に失敗しました:', err.message);
    if (mainWindow) {
      mainWindow.webContents.send(
        'python-error',
        'Pythonの起動に失敗しました。Python/faster-whisperのインストールを確認してください: ' + err.message
      );
    }
  });

  pyProcess.on('exit', (code) => {
    console.error('文字起こしプロセスが終了しました code=' + code);
    pyReady = false;
  });
}

function waitForPythonReady() {
  if (pyReady) return Promise.resolve();
  return new Promise((resolve) => pyReadyWaiters.push(resolve));
}

function transcribeFile(filePath) {
  return new Promise((resolve, reject) => {
    pendingResolve = resolve;
    pendingReject = reject;
    pyProcess.stdin.write(filePath + '\n');
  });
}

async function transcribeChunk(buffer) {
  await waitForPythonReady();
  const tmpPath = path.join(
    os.tmpdir(),
    `twlo-${Date.now()}-${Math.random().toString(36).slice(2)}.webm`
  );
  fs.writeFileSync(tmpPath, buffer);
  try {
    return await transcribeFile(tmpPath);
  } finally {
    fs.unlink(tmpPath, () => {});
  }
}

ipcMain.handle('transcribe-chunk', async (_event, arrayBuffer) => {
  const buffer = Buffer.from(arrayBuffer);
  // Pythonプロセスとのstdin/stdoutは1問1答なので、1件ずつ直列に処理する
  const result = requestQueue.then(() => transcribeChunk(buffer));
  requestQueue = result.then(
    () => {},
    () => {}
  );
  return result;
});

// ---- DeepL翻訳 ----
ipcMain.handle('translate-text', async (_event, text) => {
  return translateWithDeepL(text);
});

function translateWithDeepL(text) {
  return new Promise((resolve, reject) => {
    const apiKey = process.env.DEEPL_API_KEY;
    if (!apiKey) {
      reject(new Error('DEEPL_API_KEY が .env に設定されていません'));
      return;
    }
    // 無料プランのキーは末尾が ":fx" になっており、エンドポイントが異なる
    const isFreeKey = apiKey.endsWith(':fx');
    const host = isFreeKey ? 'api-free.deepl.com' : 'api.deepl.com';
    const postData = new URLSearchParams({
      text,
      target_lang: 'JA',
      source_lang: 'EN',
    }).toString();

    const options = {
      hostname: host,
      path: '/v2/translate',
      method: 'POST',
      headers: {
        Authorization: `DeepL-Auth-Key ${apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.translations && json.translations[0]) {
            resolve(json.translations[0].text);
          } else {
            reject(new Error(data || `DeepL API error (status ${res.statusCode})`));
          }
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}
