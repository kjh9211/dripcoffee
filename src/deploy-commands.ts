import { REST, Routes } from 'discord.js';
import { commands } from './commands/index.js';
import { loadDeployConfig } from './config.js';

const { token, clientId, guildId } = loadDeployConfig();
const body = commands.map((command) => command.data.toJSON());
const rest = new REST().setToken(token);

try {
  const route = guildId ? Routes.applicationGuildCommands(clientId, guildId) : Routes.applicationCommands(clientId);
  await rest.put(route, { body });
  console.log(`${body.length}개의 슬래시 명령을 ${guildId ? `서버(${guildId})` : '전역'}에 등록했어요.`);
} catch (error) {
  console.error('슬래시 명령 등록에 실패했어요.', error);
  process.exitCode = 1;
}
