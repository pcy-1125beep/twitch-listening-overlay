// 何ミリ秒ごとに音声を区切ってfaster-whisperに渡すか。
// 短くすると反応は速くなるが精度が落ちやすく、長くすると精度は上がるが遅延が増える。
const CHUNK_MS = 5000;

let mediaStream = null;
let recorder = null;
let running = false;

const elTranscript = document.getElementById('row-transcript');
const elTranslation = document.getElementById('row-translation');
const elStatus = document.getElementById('status');
const btnStart = document.getElementById('btn-start');
const btnStop = document.getElementById('btn-stop');
const searchInput = document.getElementById('search-input');
const searchResult = document.getElementById('search-result');

async function start() {
  try {
    mediaStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    });
  } catch (e) {
    elStatus.textContent = '音声取得に失敗しました: ' + e.message;
    return;
  }

  const audioTracks = mediaStream.getAudioTracks();
  if (audioTracks.length === 0) {
    elStatus.textContent =
      '音声トラックを取得できませんでした（OS側でシステム音声の共有が有効か確認してください）';
    stop();
    return;
  }
  const audioOnlyStream = new MediaStream(audioTracks);

  running = true;
  btnStart.disabled = true;
  btnStop.disabled = false;
  elStatus.textContent = '文字起こし中…（初回はモデル読み込みで少し時間がかかります）';

  mediaStream.getVideoTracks()[0].onended = () => stop();

  recordLoop(audioOnlyStream);
}

// CHUNK_MSごとにMediaRecorderを区切って独立したwebmファイルを作り、
// faster-whisperに渡す。区切ることで各チャンクが単体で正しくデコードできる。
function recordLoop(audioOnlyStream) {
  if (!running) return;

  const chunks = [];
  recorder = new MediaRecorder(audioOnlyStream, { mimeType: 'audio/webm;codecs=opus' });

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  recorder.onstop = async () => {
    // 次のチャンクの録音をすぐ開始して取りこぼしを減らす
    recordLoop(audioOnlyStream);

    const blob = new Blob(chunks, { type: 'audio/webm' });
    if (blob.size < 2000) return; // 極端に短い/ほぼ無音のチャンクはスキップ

    try {
      const arrayBuffer = await blob.arrayBuffer();
      const text = await window.api.transcribeChunk(arrayBuffer);
      if (text && text.trim()) {
        elTranscript.textContent = text.trim();
        translateLine(text.trim());
      }
    } catch (e) {
      elStatus.textContent = '文字起こしエラー: ' + e.message;
    }
  };

  recorder.start();
  setTimeout(() => {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }, CHUNK_MS);
}

async function translateLine(text) {
  try {
    const ja = await window.api.translate(text);
    elTranslation.textContent = ja;
  } catch (e) {
    elTranslation.textContent = '(翻訳エラー: ' + e.message + ')';
  }
}

function stop() {
  running = false;
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  if (mediaStream) mediaStream.getTracks().forEach((t) => t.stop());
  btnStart.disabled = false;
  btnStop.disabled = true;
  elStatus.textContent = '停止しました';
}

btnStart.addEventListener('click', start);
btnStop.addEventListener('click', stop);

// 単語・フレーズ検索欄: Enterで簡易翻訳(DeepL)
searchInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && searchInput.value.trim()) {
    searchResult.textContent = '検索中…';
    try {
      const ja = await window.api.translate(searchInput.value.trim());
      searchResult.textContent = ja;
    } catch (err) {
      searchResult.textContent = 'エラー: ' + err.message;
    }
  }
});

window.api.onClickThroughChanged((enabled) => {
  elStatus.textContent = enabled
    ? 'クリックスルー: ON（Ctrl+Alt+Tで解除できます）'
    : 'クリックスルー: OFF';
});

window.api.onPythonError((message) => {
  elStatus.textContent = message;
});
