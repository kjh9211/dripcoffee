import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { startApplication } from '../interactions/apply.js';
import type { Command } from '../types.js';

export const interviewCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('면접')
    .setDescription('서버 가입 면접 지원서를 작성해요.')
    .setContexts(InteractionContextType.Guild),

  async execute(interaction, repo) {
    await startApplication(interaction, repo);
  },
};
