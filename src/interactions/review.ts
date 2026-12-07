import {
  EmbedBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Guild,
  type Message,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { Application, InterviewRepository } from '../db/interviewRepository.js';
import { canReview, checkAssignableRole, isRoleBelowMember } from '../utils/permissions.js';
import { buildReviewRow } from './apply.js';
import {
  APPROVE_PREFIX,
  REJECT_MODAL_PREFIX,
  REJECT_PREFIX,
  REJECT_REASON_INPUT_ID,
  parseIdSuffix,
} from './ids.js';

const APPROVED_COLOR = 0x2ecc71;
const REJECTED_COLOR = 0xe74c3c;
const MAX_REASON_LENGTH = 500;

type ReviewInteraction = ButtonInteraction<'cached'> | ModalSubmitInteraction<'cached'>;

/**
 * 심사 공통 검증: 권한, 지원서 존재/소속 서버, 대기 상태.
 * 실패 시 응답까지 처리하고 null을 반환해요. (아직 응답하지 않은 상호작용에서만 호출)
 */
async function loadPendingApplication(
  interaction: ReviewInteraction,
  repo: InterviewRepository,
  applicationId: number | null,
): Promise<Application | null> {
  if (!canReview(interaction.memberPermissions)) {
    await interaction.reply({ content: '지원서를 심사하려면 "역할 관리" 권한이 필요해요.', flags: MessageFlags.Ephemeral });
    return null;
  }
  const application = applicationId === null ? null : repo.getApplication(applicationId);
  if (!application || application.guildId !== interaction.guildId) {
    await interaction.reply({ content: '지원서를 찾을 수 없어요.', flags: MessageFlags.Ephemeral });
    return null;
  }
  if (application.status !== 'pending') {
    await interaction.reply({ content: '이미 처리된 지원서예요.', flags: MessageFlags.Ephemeral });
    return null;
  }
  if (application.userId === interaction.user.id) {
    await interaction.reply({ content: '본인의 지원서는 심사할 수 없어요.', flags: MessageFlags.Ephemeral });
    return null;
  }
  return application;
}

/** 심사 메시지의 임베드에 결과를 표시하고 버튼을 비활성화해요. 실패하면 false. */
async function markReviewMessage(
  message: Message | null,
  applicationId: number,
  color: number,
  resultText: string,
): Promise<boolean> {
  if (!message) return false;
  try {
    const original = message.embeds[0];
    const embed = (original ? EmbedBuilder.from(original) : new EmbedBuilder().setTitle(`가입 지원서 #${applicationId}`))
      .setColor(color)
      .setFooter({ text: resultText });
    await message.edit({ embeds: [embed], components: [buildReviewRow(applicationId, true)] });
    return true;
  } catch (error) {
    console.error(`[review] application=${applicationId} 심사 메시지 수정 실패`, error);
    return false;
  }
}

async function notifyApplicant(guild: Guild, userId: string, content: string): Promise<boolean> {
  try {
    const user = await guild.client.users.fetch(userId);
    await user.send(content);
    return true;
  } catch {
    // DM을 막아 둔 사용자가 많으므로 실패해도 심사 자체는 성공으로 처리해요.
    return false;
  }
}

/**
 * 승인 선점 후 후속 처리가 실패했을 때 대기 상태로 되돌려요.
 * 그 사이 지원자가 새 지원서를 냈다면 되돌릴 수 없으므로 이 지원서를 종료 처리해요.
 */
function revertOrClose(repo: InterviewRepository, applicationId: number, message: string): string {
  if (repo.revertToPending(applicationId, 'approved')) return message;
  return `${message}\n그 사이 지원자가 새 지원서를 제출해서 이 지원서(#${applicationId})는 종료 처리했어요.`;
}

export async function handleApproveButton(
  interaction: ButtonInteraction<'cached'>,
  repo: InterviewRepository,
): Promise<void> {
  const applicationId = parseIdSuffix(interaction.customId, APPROVE_PREFIX);
  const application = await loadPendingApplication(interaction, repo, applicationId);
  if (!application) return;

  const { guild } = interaction;
  const settings = repo.getSettings(guild.id);
  const role = settings.approveRoleId ? guild.roles.cache.get(settings.approveRoleId) : undefined;
  if (!role) {
    await interaction.reply({
      content: '승인 시 부여할 역할이 설정되지 않았거나 삭제되었어요. `/면접설정 역할`로 다시 지정해 주세요.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  // 설정 이후 역할 권한·순서가 바뀌었을 수 있으므로 승인 시점에 다시 검증해요.
  const roleError = checkAssignableRole(guild, role);
  if (roleError) {
    await interaction.reply({ content: roleError, flags: MessageFlags.Ephemeral });
    return;
  }
  if (!isRoleBelowMember(guild, interaction.user.id, interaction.member.roles.highest, role)) {
    await interaction.reply({
      content: '승인 역할이 본인의 최상위 역할보다 높거나 같아서 승인할 수 없어요.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // 먼저 상태를 선점해 다른 운영진의 동시 처리를 막아요.
  if (!repo.resolveApplication(application.id, guild.id, 'approved', interaction.user.id, null)) {
    await interaction.editReply('다른 운영진이 이미 처리한 지원서예요.');
    return;
  }

  const member = await guild.members.fetch(application.userId).catch(() => null);
  if (!member) {
    await interaction.editReply(
      revertOrClose(repo, application.id, '지원자가 서버에 없어서 승인할 수 없어요. 필요하면 거절 처리해 주세요.'),
    );
    return;
  }

  try {
    await member.roles.add(role, `가입 면접 승인 #${application.id} (심사자: ${interaction.user.tag})`);
  } catch (error) {
    console.error(`[review] application=${application.id} 역할 부여 실패`, error);
    await interaction.editReply(
      revertOrClose(repo, application.id, '역할을 부여하지 못했어요. 봇의 권한과 역할 순서를 확인해 주세요.'),
    );
    return;
  }

  const edited = await markReviewMessage(
    interaction.message,
    application.id,
    APPROVED_COLOR,
    `상태: 승인됨 · 심사자: ${interaction.user.tag}`,
  );
  const dmSent = await notifyApplicant(guild, application.userId, `**${guild.name}** 가입 면접에 합격했어요! 환영해요.`);

  const notes = [`<@${application.userId}> 님의 지원서를 승인하고 ${role} 역할을 부여했어요.`];
  if (!edited) notes.push('⚠️ 심사 메시지를 갱신하지 못했어요.');
  if (!dmSent) notes.push('ℹ️ 지원자에게 DM을 보내지 못했어요.');
  await interaction.editReply({ content: notes.join('\n'), allowedMentions: { parse: [] } });
}

export async function handleRejectButton(
  interaction: ButtonInteraction<'cached'>,
  repo: InterviewRepository,
): Promise<void> {
  const applicationId = parseIdSuffix(interaction.customId, REJECT_PREFIX);
  const application = await loadPendingApplication(interaction, repo, applicationId);
  if (!application) return;

  const modal = new ModalBuilder()
    .setCustomId(`${REJECT_MODAL_PREFIX}${application.id}`)
    .setTitle(`지원서 #${application.id} 거절`)
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('거절 사유 (선택, 지원자에게 전달돼요)')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(REJECT_REASON_INPUT_ID)
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false)
            .setMaxLength(MAX_REASON_LENGTH),
        ),
    );
  await interaction.showModal(modal);
}

export async function handleRejectSubmit(
  interaction: ModalSubmitInteraction<'cached'>,
  repo: InterviewRepository,
): Promise<void> {
  const applicationId = parseIdSuffix(interaction.customId, REJECT_MODAL_PREFIX);
  // 모달을 연 뒤 권한이 회수됐을 수 있으므로 제출 시점에 다시 검증해요.
  const application = await loadPendingApplication(interaction, repo, applicationId);
  if (!application) return;

  const { guild } = interaction;
  const rawReason = interaction.fields.fields.has(REJECT_REASON_INPUT_ID)
    ? interaction.fields.getTextInputValue(REJECT_REASON_INPUT_ID).trim()
    : '';
  const reason = rawReason ? rawReason.slice(0, MAX_REASON_LENGTH) : null;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!repo.resolveApplication(application.id, guild.id, 'rejected', interaction.user.id, reason)) {
    await interaction.editReply('다른 운영진이 이미 처리한 지원서예요.');
    return;
  }

  const message = interaction.isFromMessage() ? interaction.message : null;
  const edited = await markReviewMessage(
    message,
    application.id,
    REJECTED_COLOR,
    `상태: 거절됨 · 심사자: ${interaction.user.tag}${reason ? ` · 사유: ${reason.slice(0, 200)}` : ''}`,
  );
  const dmSent = await notifyApplicant(
    guild,
    application.userId,
    `**${guild.name}** 가입 면접 결과, 이번에는 함께하지 못하게 되었어요.${reason ? `\n사유: ${reason}` : ''}`,
  );

  const notes = [`<@${application.userId}> 님의 지원서를 거절했어요.`];
  if (!edited) notes.push('⚠️ 심사 메시지를 갱신하지 못했어요.');
  if (!dmSent) notes.push('ℹ️ 지원자에게 DM을 보내지 못했어요.');
  await interaction.editReply({ content: notes.join('\n'), allowedMentions: { parse: [] } });
}
