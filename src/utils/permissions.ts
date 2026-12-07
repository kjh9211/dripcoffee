import {
  PermissionFlagsBits,
  type Guild,
  type GuildBasedChannel,
  type PermissionsBitField,
  type Role,
} from 'discord.js';

/** 면접 통과만으로 자동 부여되면 위험한 권한들이에요. */
const DANGEROUS_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.MentionEveryone,
];

/** 봇이 이 역할을 부여할 수 있는지 확인해요. 불가능하면 사유 문자열을 반환해요. */
export function checkAssignableRole(guild: Guild, role: Role): string | null {
  if (role.id === guild.id) return '@everyone 역할은 지정할 수 없어요.';
  if (role.managed) return '봇이나 연동 서비스가 관리하는 역할은 지정할 수 없어요.';
  if (role.permissions.any(DANGEROUS_PERMISSIONS)) {
    return '관리자·관리 권한(서버/역할/채널/메시지 관리, 추방, 차단, 타임아웃, @everyone 멘션 등)이 있는 역할은 자동 부여할 수 없어요.';
  }

  const me = guild.members.me;
  if (!me) return '봇의 서버 멤버 정보를 불러오지 못했어요.';
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return '봇에게 "역할 관리" 권한이 없어요.';
  }
  if (role.comparePositionTo(me.roles.highest) >= 0) {
    return '봇의 최상위 역할보다 낮은 역할만 부여할 수 있어요. 서버 설정에서 봇 역할을 더 위로 올려 주세요.';
  }
  return null;
}

/** 봇이 채널에 지원서(임베드+버튼)를 올릴 수 있는지 확인해요. */
export function checkSendableChannel(guild: Guild, channel: GuildBasedChannel): string | null {
  if (!channel.isTextBased()) return '텍스트 채널만 지정할 수 있어요.';
  const me = guild.members.me;
  if (!me) return '봇의 서버 멤버 정보를 불러오지 못했어요.';
  const perms = channel.permissionsFor(me);
  const required = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
  ];
  if (!perms.has(required)) {
    return '봇에게 해당 채널의 "채널 보기", "메시지 보내기", "링크 첨부" 권한이 필요해요.';
  }
  return null;
}

// 권한 판정에는 디스코드가 계산해 준 interaction.memberPermissions를 사용해요(타임아웃·채널 권한 반영).
export function canManageInterview(permissions: Readonly<PermissionsBitField>): boolean {
  return permissions.has(PermissionFlagsBits.ManageGuild);
}

export function canReview(permissions: Readonly<PermissionsBitField>): boolean {
  return permissions.has(PermissionFlagsBits.ManageRoles);
}

/** 운영진이 자신보다 높거나 같은 역할을 다루는 권한 상승을 막아요. 서버 소유자는 예외예요. */
export function isRoleBelowMember(guild: Guild, memberId: string, memberHighest: Role, role: Role): boolean {
  return guild.ownerId === memberId || role.comparePositionTo(memberHighest) < 0;
}
