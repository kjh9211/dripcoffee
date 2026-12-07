import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { Answer, InterviewRepository } from '../db/interviewRepository.js';
import { checkSendableChannel } from '../utils/permissions.js';
import {
  APPLY_BUTTON_ID,
  APPLY_MODAL_ID,
  APPROVE_PREFIX,
  REJECT_PREFIX,
  questionInputId,
} from './ids.js';

const MAX_ANSWER_LENGTH = 1000;

export const PENDING_COLOR = 0xf1c40f;

/** 지원 안내 패널 메시지에 붙일 "지원하기" 버튼이에요. */
export function buildApplyPanelRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(APPLY_BUTTON_ID).setLabel('지원하기').setStyle(ButtonStyle.Primary),
  );
}

export function buildReviewRow(applicationId: number, disabled = false): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${APPROVE_PREFIX}${applicationId}`)
      .setLabel('승인')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`${REJECT_PREFIX}${applicationId}`)
      .setLabel('거절')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
  );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** /면접 명령 또는 "지원하기" 버튼으로 지원 모달을 띄워요. */
export async function startApplication(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  repo: InterviewRepository,
): Promise<void> {
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: '서버 안에서만 지원할 수 있어요.', flags: MessageFlags.Ephemeral });
    return;
  }

  const { guild, member } = interaction;
  const settings = repo.getSettings(guild.id);
  const questions = repo.listQuestions(guild.id);

  if (!settings.reviewChannelId || !settings.approveRoleId || questions.length === 0) {
    await interaction.reply({
      content: '아직 이 서버의 면접 설정이 끝나지 않았어요. 운영진에게 문의해 주세요.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (member.roles.cache.has(settings.approveRoleId)) {
    await interaction.reply({ content: '이미 승인된 멤버예요.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (repo.getPendingApplication(guild.id, member.id)) {
    await interaction.reply({
      content: '이미 심사 대기 중인 지원서가 있어요. 결과를 기다려 주세요.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const modal = new ModalBuilder().setCustomId(APPLY_MODAL_ID).setTitle(truncate(`${guild.name} 가입 면접`, 45));
  modal.addLabelComponents(
    questions.map((q) =>
      new LabelBuilder().setLabel(q.text).setTextInputComponent(
        new TextInputBuilder()
          .setCustomId(questionInputId(q.id))
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(MAX_ANSWER_LENGTH),
      ),
    ),
  );

  await interaction.showModal(modal);
}

/** 지원 모달 제출을 처리해요: 저장 → 심사 채널에 게시 → 지원자에게 안내. */
export async function handleApplySubmit(
  interaction: ModalSubmitInteraction,
  repo: InterviewRepository,
): Promise<void> {
  if (!interaction.inCachedGuild()) {
    await interaction.reply({ content: '서버 안에서만 지원할 수 있어요.', flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const { guild, user } = interaction;
  const settings = repo.getSettings(guild.id);
  const questions = repo.listQuestions(guild.id);

  if (!settings.reviewChannelId || !settings.approveRoleId || questions.length === 0) {
    await interaction.editReply('면접 설정이 변경되어 지원을 접수하지 못했어요. 운영진에게 문의해 주세요.');
    return;
  }

  // 모달을 연 뒤 질문이 바뀌었을 수 있으므로 현재 질문 기준으로 답변을 모아요.
  const answers: Answer[] = [];
  for (const q of questions) {
    const id = questionInputId(q.id);
    if (!interaction.fields.fields.has(id)) {
      await interaction.editReply('작성 중에 면접 질문이 변경되었어요. 다시 지원해 주세요.');
      return;
    }
    const value = interaction.fields.getTextInputValue(id).trim();
    if (!value) {
      await interaction.editReply('모든 질문에 답변해 주세요.');
      return;
    }
    answers.push({ question: q.text, answer: truncate(value, MAX_ANSWER_LENGTH) });
  }

  const channel = guild.channels.cache.get(settings.reviewChannelId);
  const channelError = channel ? checkSendableChannel(guild, channel) : '심사 채널을 찾을 수 없어요.';
  if (!channel || channelError || !channel.isTextBased()) {
    console.warn(`[apply] guild=${guild.id} 심사 채널 사용 불가: ${channelError}`);
    await interaction.editReply('지금은 지원서를 접수할 수 없어요. 운영진에게 문의해 주세요.');
    return;
  }

  const applicationId = repo.createApplication(guild.id, user.id, answers);
  if (applicationId === null) {
    await interaction.editReply('이미 심사 대기 중인 지원서가 있어요. 결과를 기다려 주세요.');
    return;
  }

  const embed = new EmbedBuilder()
    .setTitle(`가입 지원서 #${applicationId}`)
    .setColor(PENDING_COLOR)
    .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL() })
    .setDescription(`지원자: <@${user.id}> (\`${user.id}\`)`)
    .addFields(answers.map((a) => ({ name: truncate(a.question, 256), value: truncate(a.answer, 1024) })))
    .setFooter({ text: '상태: 심사 대기' })
    .setTimestamp();

  try {
    await channel.send({
      embeds: [embed],
      components: [buildReviewRow(applicationId)],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    repo.deleteApplication(applicationId);
    console.error(`[apply] guild=${guild.id} 지원서 게시 실패`, error);
    await interaction.editReply('지원서를 심사 채널에 올리지 못했어요. 잠시 후 다시 시도하거나 운영진에게 문의해 주세요.');
    return;
  }

  await interaction.editReply('지원서가 접수되었어요. 운영진이 확인한 뒤 결과를 알려 드릴게요.');
}
