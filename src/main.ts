import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ButtonInteraction,
  type Interaction,
  type ModalSubmitInteraction,
} from 'discord.js';
import { commands } from './commands/index.js';
import { loadBotConfig } from './config.js';
import { openDatabase } from './db/database.js';
import { InterviewRepository } from './db/interviewRepository.js';
import { handleApplySubmit, startApplication } from './interactions/apply.js';
import {
  APPLY_BUTTON_ID,
  APPLY_MODAL_ID,
  APPROVE_PREFIX,
  ID_PREFIX,
  REJECT_MODAL_PREFIX,
  REJECT_PREFIX,
} from './interactions/ids.js';
import { handleApproveButton, handleRejectButton, handleRejectSubmit } from './interactions/review.js';

const config = loadBotConfig();
const db = openDatabase(config.databasePath);
const repo = new InterviewRepository(db);
const commandMap = new Map(commands.map((command) => [command.data.name, command]));

// 멤버 정보는 상호작용 페이로드와 REST 조회로 얻으므로 특권 인텐트(GuildMembers)는 필요 없어요.
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function replyUnavailable(interaction: ButtonInteraction | ModalSubmitInteraction): Promise<void> {
  await interaction.reply({ content: '이 버튼은 더 이상 사용할 수 없어요.', flags: MessageFlags.Ephemeral });
}

async function route(interaction: Interaction): Promise<void> {
  if (interaction.isChatInputCommand()) {
    const command = commandMap.get(interaction.commandName);
    if (command) await command.execute(interaction, repo);
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith(ID_PREFIX)) {
    const { customId } = interaction;
    if (customId === APPLY_BUTTON_ID) return startApplication(interaction, repo);
    if (!interaction.inCachedGuild()) return replyUnavailable(interaction);
    if (customId.startsWith(APPROVE_PREFIX)) return handleApproveButton(interaction, repo);
    if (customId.startsWith(REJECT_PREFIX)) return handleRejectButton(interaction, repo);
    return replyUnavailable(interaction);
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith(ID_PREFIX)) {
    const { customId } = interaction;
    if (customId === APPLY_MODAL_ID) return handleApplySubmit(interaction, repo);
    if (!interaction.inCachedGuild()) return replyUnavailable(interaction);
    if (customId.startsWith(REJECT_MODAL_PREFIX)) return handleRejectSubmit(interaction, repo);
    return replyUnavailable(interaction);
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    await route(interaction);
  } catch (error) {
    console.error('[interaction] 처리 중 오류', error);
    if (!interaction.isRepliable()) return;
    const content = '처리 중 오류가 발생했어요. 잠시 후 다시 시도해 주세요.';
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content, flags: MessageFlags.Ephemeral });
      }
    } catch (replyError) {
      console.error('[interaction] 오류 응답 전송 실패', replyError);
    }
  }
});

client.once(Events.ClientReady, (ready) => {
  console.log(`${ready.user.tag}(으)로 로그인했어요.`);
});

function shutdown(): void {
  void client.destroy().finally(() => {
    db.close();
    process.exit(0);
  });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

await client.login(config.token);
