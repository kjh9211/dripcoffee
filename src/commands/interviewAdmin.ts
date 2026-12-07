import {
  ChannelType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { MAX_QUESTIONS, MAX_QUESTION_LENGTH, type InterviewRepository } from '../db/interviewRepository.js';
import { buildApplyPanelRow } from '../interactions/apply.js';
import type { Command } from '../types.js';
import {
  canManageInterview,
  canReview,
  checkAssignableRole,
  checkSendableChannel,
  isRoleBelowMember,
} from '../utils/permissions.js';

type CachedInteraction = ChatInputCommandInteraction<'cached'>;

async function replyEphemeral(interaction: CachedInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
}

async function setChannel(interaction: CachedInteraction, repo: InterviewRepository): Promise<void> {
  const channel = interaction.options.getChannel('채널', true);
  const error = checkSendableChannel(interaction.guild, channel);
  if (error) return replyEphemeral(interaction, error);
  repo.setReviewChannel(interaction.guildId, channel.id);
  await replyEphemeral(interaction, `지원서를 ${channel} 채널에 올리도록 설정했어요.`);
}

async function setRole(interaction: CachedInteraction, repo: InterviewRepository): Promise<void> {
  // 역할 부여 설정이므로 "역할 관리" 권한도 요구해요.
  if (!canReview(interaction.memberPermissions)) {
    return replyEphemeral(interaction, '승인 역할을 지정하려면 "역할 관리" 권한도 필요해요.');
  }
  const role = interaction.options.getRole('역할', true);
  const error = checkAssignableRole(interaction.guild, role);
  if (error) return replyEphemeral(interaction, error);
  // 운영진이 자신보다 높은 역할을 자동 부여되도록 설정하는 권한 상승을 막아요.
  if (!isRoleBelowMember(interaction.guild, interaction.user.id, interaction.member.roles.highest, role)) {
    return replyEphemeral(interaction, '자신의 최상위 역할보다 낮은 역할만 지정할 수 있어요.');
  }
  repo.setApproveRole(interaction.guildId, role.id);
  await replyEphemeral(interaction, `승인 시 ${role} 역할을 부여하도록 설정했어요.`);
}

async function addQuestion(interaction: CachedInteraction, repo: InterviewRepository): Promise<void> {
  const text = interaction.options.getString('내용', true).trim();
  if (!text) return replyEphemeral(interaction, '질문 내용을 입력해 주세요.');
  // 모달 라벨 제한은 UTF-16 길이 기준이라 이모지가 섞이면 45자 안이어도 초과할 수 있어요.
  if (text.length > MAX_QUESTION_LENGTH) {
    return replyEphemeral(interaction, `질문이 너무 길어요. (이모지는 2자로 계산돼요, 최대 ${MAX_QUESTION_LENGTH}자)`);
  }
  const result = repo.addQuestion(interaction.guildId, text);
  if (!result.ok) {
    return replyEphemeral(interaction, `질문은 최대 ${MAX_QUESTIONS}개까지 등록할 수 있어요.`);
  }
  await replyEphemeral(interaction, `${result.position}번 질문을 추가했어요: ${text}`);
}

async function removeQuestion(interaction: CachedInteraction, repo: InterviewRepository): Promise<void> {
  const position = interaction.options.getInteger('번호', true);
  if (!repo.removeQuestion(interaction.guildId, position)) {
    return replyEphemeral(interaction, `${position}번 질문이 없어요.`);
  }
  await replyEphemeral(interaction, `${position}번 질문을 삭제했어요. 뒤 질문들의 번호가 하나씩 당겨졌어요.`);
}

async function showStatus(interaction: CachedInteraction, repo: InterviewRepository): Promise<void> {
  const settings = repo.getSettings(interaction.guildId);
  const questions = repo.listQuestions(interaction.guildId);
  const embed = new EmbedBuilder()
    .setTitle('면접 설정')
    .addFields(
      { name: '심사 채널', value: settings.reviewChannelId ? `<#${settings.reviewChannelId}>` : '미설정', inline: true },
      { name: '승인 역할', value: settings.approveRoleId ? `<@&${settings.approveRoleId}>` : '미설정', inline: true },
      {
        name: `질문 (${questions.length}/${MAX_QUESTIONS})`,
        value: questions.length ? questions.map((q) => `${q.position}. ${q.text}`).join('\n') : '등록된 질문이 없어요.',
      },
    );
  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function postPanel(interaction: CachedInteraction, repo: InterviewRepository): Promise<void> {
  const { channel, guild } = interaction;
  if (!channel) return replyEphemeral(interaction, '이 채널에는 패널을 올릴 수 없어요.');
  const error = checkSendableChannel(guild, channel);
  if (error) return replyEphemeral(interaction, error);

  const settings = repo.getSettings(guild.id);
  if (!settings.reviewChannelId || !settings.approveRoleId || repo.listQuestions(guild.id).length === 0) {
    return replyEphemeral(interaction, '심사 채널, 승인 역할, 질문(1개 이상)을 먼저 설정해 주세요.');
  }

  const message = interaction.options.getString('안내문')?.trim() || '아래 버튼을 눌러 가입 면접 지원서를 작성해 주세요.';
  const embed = new EmbedBuilder().setTitle(`${guild.name} 가입 면접`).setDescription(message);
  try {
    await channel.send({ embeds: [embed], components: [buildApplyPanelRow()], allowedMentions: { parse: [] } });
  } catch (err) {
    console.error(`[admin] guild=${guild.id} 패널 게시 실패`, err);
    return replyEphemeral(interaction, '패널을 올리지 못했어요. 봇 권한을 확인해 주세요.');
  }
  await replyEphemeral(interaction, '지원 패널을 올렸어요.');
}

export const interviewAdminCommand: Command = {
  data: new SlashCommandBuilder()
    .setName('면접설정')
    .setDescription('가입 면접 기능을 설정해요. (운영진 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('채널')
        .setDescription('지원서가 올라갈 심사 채널을 지정해요.')
        .addChannelOption((opt) =>
          opt
            .setName('채널')
            .setDescription('심사 채널')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('역할')
        .setDescription('승인 시 부여할 역할을 지정해요.')
        .addRoleOption((opt) => opt.setName('역할').setDescription('부여할 역할').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('질문추가')
        .setDescription(`면접 질문을 추가해요. (최대 ${MAX_QUESTIONS}개)`)
        .addStringOption((opt) =>
          opt
            .setName('내용')
            .setDescription(`질문 내용 (최대 ${MAX_QUESTION_LENGTH}자)`)
            .setMaxLength(MAX_QUESTION_LENGTH)
            .setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('질문삭제')
        .setDescription('면접 질문을 삭제해요.')
        .addIntegerOption((opt) =>
          opt.setName('번호').setDescription('삭제할 질문 번호').setMinValue(1).setMaxValue(MAX_QUESTIONS).setRequired(true),
        ),
    )
    .addSubcommand((sub) => sub.setName('보기').setDescription('현재 면접 설정과 질문 목록을 봐요.'))
    .addSubcommand((sub) =>
      sub
        .setName('패널')
        .setDescription('현재 채널에 "지원하기" 버튼 패널을 올려요.')
        .addStringOption((opt) => opt.setName('안내문').setDescription('패널에 표시할 안내문').setMaxLength(1000)),
    ),

  async execute(interaction, repo) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply({ content: '서버 안에서만 사용할 수 있어요.', flags: MessageFlags.Ephemeral });
      return;
    }
    // 서버 설정에서 명령 권한이 바뀌었을 수 있으므로 코드에서도 다시 검증해요.
    if (!canManageInterview(interaction.memberPermissions)) {
      await replyEphemeral(interaction, '이 명령은 "서버 관리" 권한이 있어야 사용할 수 있어요.');
      return;
    }

    switch (interaction.options.getSubcommand()) {
      case '채널':
        return setChannel(interaction, repo);
      case '역할':
        return setRole(interaction, repo);
      case '질문추가':
        return addQuestion(interaction, repo);
      case '질문삭제':
        return removeQuestion(interaction, repo);
      case '보기':
        return showStatus(interaction, repo);
      case '패널':
        return postPanel(interaction, repo);
      default:
        await replyEphemeral(interaction, '알 수 없는 하위 명령이에요.');
    }
  },
};
