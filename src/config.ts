import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`환경 변수 ${name}이(가) 설정되지 않았어요. .env.example을 참고해 .env를 만들어 주세요.`);
  }
  return value;
}

function optional(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export function loadBotConfig() {
  return {
    token: required('BOT_TOKEN'),
    databasePath: optional('DATABASE_PATH') ?? './data/interview.db',
  };
}

export function loadDeployConfig() {
  return {
    token: required('BOT_TOKEN'),
    clientId: required('CLIENT_ID'),
    guildId: optional('GUILD_ID'),
  };
}
