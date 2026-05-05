require("dotenv").config();
const express = require('express');
const http = require('http');
const { Server } = require("socket.io");
const OpenAI = require("openai");
const path = require("path");
const fs = require("fs");
const util = require("util");
const execAsync = util.promisify(require("child_process").exec);
const { search, song_url, lyric } = require('NeteaseCloudMusicApi');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingTimeout: 60000 });

app.use(express.static(path.join(__dirname, 'public')));
app.use('/audio', express.static(__dirname));

const deepseek = new OpenAI({
  baseURL: 'https://api.deepseek.com',
  apiKey: process.env.DEEPSEEK_API_KEY
});

const WEBM_PATH = path.join(__dirname, "input.webm");
const WAV_PATH = path.join(__dirname, "input.wav");
const VOICE_PATH = path.join(__dirname, "dj_voice.mp3");

async function transcribeLocal() {
  if (!fs.existsSync(WAV_PATH)) return null;
  const safeWavPath = WAV_PATH.replace(/\\/g, '/');
  const pyScript = `
import os
os.environ["HF_ENDPOINT"] = "https://hf-mirror.com"
import sys
sys.stdout.reconfigure(encoding='utf-8')
try:
    from faster_whisper import WhisperModel
    model = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=8)
    segments, _ = model.transcribe(r"${safeWavPath}")
    text = "".join([s.text for s in segments])
    print(text.strip())
except Exception as e:
    print("ERROR: " + str(e))
  `;
  const tempPy = path.join(__dirname, "stt_core.py");
  fs.writeFileSync(tempPy, pyScript);
  try {
    const { stdout } = await execAsync(`python "${tempPy}"`, { encoding: 'utf-8' });
    const result = stdout.trim();
    if (result.includes("ERROR")) {
        console.log("Python报错日志:", result);
        return null;
    }
    return result;
  } catch (e) {
    console.log("执行Python进程失败:", e);
    return null;
  }
}

async function generateDJVoice(text) {
  const cleanText = text.replace(/"/g, '').replace(/\n/g, ' ');
  const edgeCmd = `edge-tts --voice zh-CN-YunyangNeural --text "${cleanText}" --write-media "${VOICE_PATH}"`;
  await execAsync(edgeCmd);
}

async function getMusicData(keyword) {
  try {
    const searchRes = await search({ keywords: keyword, limit: 5 });
    if (!searchRes.body.result.songs) return null;

    let target = null;
    for (const s of searchRes.body.result.songs) {
        if (s.fee === 0 || s.fee === 8) { target = s; break; }
    }
    if (!target) return null;

    const [u, l] = await Promise.all([
        song_url({ id: target.id, level: 'standard' }),
        lyric({ id: target.id })
    ]);

    return {
      name: target.name,
      artist: target.artists[0].name,
      url: u.body.data[0].url,
      lrc: (l.body.lrc && l.body.lrc.lyric) ? l.body.lrc.lyric : "[00:00.00]本歌曲暂无歌词"
    };
  } catch (e) { return null; }
}

io.on('connection', (socket) => {
  socket.on('send_audio', async (buf) => {
    socket.emit('status', '正在识别语音（首次需下载模型文件，请等待）...');
    fs.writeFileSync(WEBM_PATH, Buffer.from(buf));
    try { await execAsync(`ffmpeg -nostdin -y -v quiet -i "${WEBM_PATH}" -ar 16000 -ac 1 "${WAV_PATH}"`); } catch (e) { return; }

    const txt = await transcribeLocal();
    if (!txt) { socket.emit('status', '没听清内容'); return; }
    
    socket.emit('text_chunk', `你说: ${txt}`);
    try {
      const songRes = await deepseek.chat.completions.create({
        model: "deepseek-chat",
        messages: [{ role: "user", content: `用户说：“${txt}”。推荐一首中文歌。只输出“歌名 歌手”。` }]
      });
      const info = await getMusicData(songRes.choices[0].message.content.trim());
      if (!info || !info.url) { socket.emit('status', '未找到可用音源'); return; }

      const djRes = await deepseek.chat.completions.create({
        model: "deepseek-chat",
        messages: [{ role: "user", content: `下一首是${info.artist}的《${info.name}》。写一段30字电台报幕。` }]
      });
      await generateDJVoice(djRes.choices[0].message.content);
      
      socket.emit('play_sequence', {
        djAudio: '/audio/dj_voice.mp3?t=' + Date.now(),
        songAudio: info.url,
        trackInfo: `${info.name} - ${info.artist}`,
        lrc: info.lrc
      });
    } catch (e) { socket.emit('status', '网络错误'); }
  });
});

server.listen(8080);