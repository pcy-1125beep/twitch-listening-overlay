# Twitch Listening Overlay

英語配信を見ながらリスニング学習するための、透過デスクトップオーバーレイアプリです。
デスクトップの音声をリアルタイムで文字起こし・翻訳し、ゲームや配信画面の上に字幕のように重ねて表示します。

## 特徴

- **文字起こし → 翻訳の2段表示**: 英語の発話をそのまま表示しつつ、日本語訳も同時に確認できる
- **単語・フレーズ検索**: わからない表現をその場で入力し、簡易翻訳で意味を確認できる
- **背景透過・常に最前面**: ゲームや配信画面を隠さずに重ねて表示
- **クリックスルー切り替え**: ホットキー一つで、ウィンドウの下にあるアプリの操作を邪魔しないモードに切り替え可能
- **完全ローカルな文字起こし**: クラウドの音声認識APIを使わず、ローカルで実行されるWhisperモデル(faster-whisper)で処理するため、想定外の従量課金が発生しない

## デモ

![screenshot placeholder](docs/screenshot.png)
*(スクリーンショットはこちらに配置予定)*

## 背景・モチベーション

英語のIRL配信をリスニング教材として活用したいが、字幕がない配信も多く、聞き取れない箇所でつまずいてしまうという課題がありました。
既存の翻訳ツールの多くはブラウザのタブ単位・クラウドAPI前提で、ゲームをしながらの「ながら視聴」用途や、コスト面での安心感(気づいたら従量課金が発生している、といった事態の回避)を満たすものが見当たらなかったため、自作しました。

## アーキテクチャ

```
デスクトップ音声取得 (Electron / getDisplayMedia)
        │  約5秒ごとに音声チャンクへ分割
        ▼
ローカル常駐Pythonプロセス (faster-whisper)
        │  英語音声 → 英語テキストへ文字起こし
        ▼
DeepL API
        │  英語テキスト → 日本語へ翻訳
        ▼
オーバーレイUI（Electronレンダラー）に表示
```

Electron(Node.js)とPython(faster-whisper)は別プロセスとして起動し、標準入出力でやり取りしています。
Pythonプロセスはアプリ起動時に一度だけWhisperモデルを読み込み、以降は常駐したまま音声チャンクを順次処理します。

## 技術スタック

| 領域 | 技術 |
|---|---|
| デスクトップアプリ | Electron（透過・フレームレス・常に最前面ウィンドウ） |
| 音声取得 | `getDisplayMedia` + Electron `setDisplayMediaRequestHandler`（システム音声ループバック） |
| 音声認識 | faster-whisper（ローカル実行、Python常駐プロセス） |
| 翻訳 | DeepL API |
| プロセス間通信 | Node.js `child_process` + 標準入出力（JSON） |

## セットアップ

### 必要環境

- Node.js（LTS版）
- Python 3.9〜3.12
- DeepL APIキー（[DeepL API Free](https://www.deepl.com/ja/your-account/keys)で取得、無料枠あり）

### 手順

```bash
# 1. Node側の依存関係
npm install

# 2. Python側の依存関係（仮想環境を推奨）
cd python
python -m venv venv
source venv/bin/activate   # Windowsは venv\Scripts\activate.bat
pip install -r requirements.txt
cd ..

# 3. APIキーの設定
cp .env.example .env
# .env を開き、DEEPL_API_KEY を設定

# 4. 起動
npm start
```

初回起動時はWhisperモデルのダウンロードが発生するため、起動に時間がかかります(2回目以降はキャッシュされ高速化)。

### 環境変数（`.env`）

| 変数名 | 説明 | 既定値 |
|---|---|---|
| `DEEPL_API_KEY` | DeepL APIキー（必須） | - |
| `WHISPER_MODEL` | Whisperモデルサイズ（`tiny.en`〜`large-v3`） | `small.en` |
| `WHISPER_DEVICE` | 実行デバイス（`cpu` / `cuda`） | `cpu` |
| `WHISPER_COMPUTE_TYPE` | 量子化方式 | `int8` |
| `WHISPER_BEAM_SIZE` | ビームサーチ幅（小さいほど高速・精度は低下） | `5` |
| `WHISPER_CPU_THREADS` | CPU使用スレッド数（`0`で自動） | `0` |
| `PYTHON_PATH` | 使用するPythonコマンド | OS依存で自動判定 |

## 使い方

1. 「開始」ボタンを押し、OS標準の画面共有ダイアログでシステム音声の共有を有効にする
   - Windows: 「画面全体」選択 + 「システム音声も共有」にチェック
   - macOS: システム音声のループバックにはOS標準機能がないため、[BlackHole](https://github.com/ExistentialAudio/BlackHole)等の仮想オーディオデバイスが別途必要
2. 配信を再生すると、約5秒ごとに文字起こし・翻訳が更新される
3. わからない単語・フレーズは検索欄に入力してEnter
4. `Ctrl+Alt+T` でクリックスルーのON/OFFを切り替え

## パフォーマンスチューニング

CPU性能によっては、既定モデル(`small.en`)で処理が音声の長さに追いつかず、字幕の遅延が蓄積することがあります。
その場合は以下を`.env`に設定してください（上から順に効果が大きい）。

1. `WHISPER_MODEL=base.en`（または`tiny.en`）
2. `WHISPER_BEAM_SIZE=1`
3. `WHISPER_CPU_THREADS=<物理コア数>`

Pythonプロセスの標準エラー出力に処理時間(`[whisper] chunk processed in X.XXs`)がログされるため、チューニングの目安にできます。

## 既知の制限

- 約5秒単位でのチャンク処理のため、単語単位のリアルタイム更新ではない（文の途中で区切られることがある）
- macOSはシステム音声取得に仮想オーディオデバイスが必要
- 単語検索はDeepLの汎用翻訳を利用しているため、辞書的な情報（品詞・例文等）は表示されない
- 文字起こし・翻訳とも直近1チャンクのみの表示（履歴保持機能は未実装）

## 今後の拡張候補

- 文字起こし履歴のログ表示・保存
- スライディングウィンドウ方式による更新頻度の向上
- 検索欄への辞書的な情報（品詞・例文）の追加

## ライセンス

個人利用目的で作成したプロジェクトです。
