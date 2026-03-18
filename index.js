const { Client, GatewayIntentBits } = require('discord.js');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { JWT } = require('google-auth-library');
const { GoogleSpreadsheet } = require('google-spreadsheet');

process.on('unhandledRejection', error => {
  console.error('❌ Необработанная ошибка:', error);
});
process.on('uncaughtException', error => {
  console.error('❌ Непойманная ошибка:', error);
});

// ===== ТВОИ ДАННЫЕ =====
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const GEMINI_KEY = process.env.GEMINI_KEY;
const SPREADSHEET_ID = process.env.SPREADSHEET_ID;

// ===== ИНИЦИАЛИЗАЦИЯ =====
const client = new Client({
  intents: [
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.Guilds
  ]
});

const genAI = new GoogleGenerativeAI(GEMINI_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash-lite" });

let doc = null;

async function initGoogleSheets() {
  try {
    const credentials = require('./google-credentials.json');
    
    const serviceAccountAuth = new JWT({
      email: credentials.client_email,
      key: credentials.private_key,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    
    doc = new GoogleSpreadsheet(SPREADSHEET_ID, serviceAccountAuth);
    await doc.loadInfo();
    console.log("✅ Подключено к Google Sheets:", doc.title);
    
    let sheet = doc.sheetsByIndex[0];
    
    if (!sheet) {
      sheet = await doc.addSheet({ title: 'Sheet1' });
      console.log("✅ Создан новый лист");
    }
    
    // Заголовки: Время, Сотрудник, Тип, Задача, Ссылка, ВремяРаботы, Статус
    await sheet.setHeaderRow(['Время', 'Сотрудник', 'Тип', 'Задача', 'Ссылка', 'Время работы (ч)', 'Статус']);
    console.log("✅ Заголовки установлены");
    
  } catch (error) {
    console.error("❌ Ошибка подключения к Google Sheets:", error);
    console.log("⚠️ Бот будет работать без записи в таблицу");
  }
}

async function writeToSheet(analysis, message) {
  if (!doc) {
    console.log("⚠️ Нет подключения к таблице, пропускаем запись");
    return;
  }
  
  try {
    const sheet = doc.sheetsByIndex[0];
    
    const now = new Date();
    const timeString = now.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    
    // Берем ПОЛНОЕ сообщение как задачу
    const fullMessage = message.content;
    
    console.log("📝 Запись в таблицу:", {
      время: timeString,
      сотрудник: message.author.username,
      тип: analysis.type,
      задача: fullMessage
    });
    
    await sheet.addRow({
      Время: timeString,
      Сотрудник: message.author.username,
      Тип: analysis.type,
      Задача: fullMessage,  // теперь записывается всё сообщение
      Ссылка: message.url,
      'Время работы (ч)': '',  // пока пусто, заполнится формулой
      Статус: 'новый'
    });
    
    console.log("✅ Записано в таблицу");
    
  } catch (error) {
    console.error("❌ Ошибка записи в таблицу:", error);
  }
}

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  
  const REPORTS_CHANNEL_ID = "1475480931711320114";
  if (message.channel.id !== REPORTS_CHANNEL_ID) return;

  console.log("👤", message.author.username, ":", message.content);

  try {
    // Улучшенный промпт для коротких сообщений
    const prompt = `
Проанализируй сообщение от сотрудника геймдев-студии: "${message.content}"

Это сообщение может быть коротким. Определи тип по ключевым словам:

ТИПЫ СОБЫТИЙ:
- "start" — если есть слова: начал, старт, приступил, погнал, в бой, работаю, вернулся
- "end" — если есть слова: закончил, готово, сдал, отстрелялся, всё, завершил, пока
- "break" — если есть слова: обед, чай, перерыв, отвлекся, афк, кофе, покурить
- "task" — если есть слова: делаю, пилю, кодинг, работаю над, правлю, создаю
- "unknown" — если ничего не подходит

Даже если сообщение очень короткое (например "Начал" или "Обед") — определи тип правильно.

ОПИСАНИЕ ЗАДАЧИ:
- Для "start": вытащи задачу из сообщения (если есть) или оставь пустым
- Для "end": кратко опиши, что закончил
- Для "break": укажи тип перерыва (обед, чай, и т.д.)
- Для "task": кратко опиши задачу

Верни ТОЛЬКО JSON:
{
  "type": "start/end/task/break/unknown",
  "task": "краткое описание"
}

Примеры:
Сообщение: "Начал" → { "type": "start", "task": "" }
Сообщение: "Начал работу над инвентарем" → { "type": "start", "task": "работа над инвентарем" }
Сообщение: "Обед" → { "type": "break", "task": "обед" }
Сообщение: "Закончил" → { "type": "end", "task": "" }
`;

    const result = await model.generateContent(prompt);
    const response = result.response.text();
    const jsonStr = response.replace(/```json|```/g, '').trim();
    const analysis = JSON.parse(jsonStr);
    
    console.log("🤖 Анализ:", analysis);
    
    await writeToSheet(analysis, message);
    
  } catch (error) {
    console.error("❌ Ошибка при анализе:", error);
    // При ошибке пытаемся определить тип вручную
    let fallbackType = 'unknown';
    const content = message.content.toLowerCase();
    
    if (content.includes('начал') || content.includes('старт') || content.includes('погнал')) {
      fallbackType = 'start';
    } else if (content.includes('закончил') || content.includes('готово') || content.includes('сдал')) {
      fallbackType = 'end';
    } else if (content.includes('обед') || content.includes('чай') || content.includes('перерыв') || content.includes('афк')) {
      fallbackType = 'break';
    } else if (content.includes('делаю') || content.includes('пилю') || content.includes('работаю')) {
      fallbackType = 'task';
    }
    
    await writeToSheet({ 
      type: fallbackType, 
      task: message.content.substring(0, 100) 
    }, message);
  }
});
async function start() {
  await initGoogleSheets();
  client.login(DISCORD_TOKEN);
}

start();