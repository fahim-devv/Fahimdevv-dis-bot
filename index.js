import {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder
} from 'discord.js';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import 'dotenv/config';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DISCORD_TOKEN = (process.env.DISCORD_TOKEN || '').trim();
const OWNER_PASSCODE = (process.env.OWNER_PASSCODE || 'FAHIMDEV-ADMIN').trim();
const PREFIX = (process.env.BOT_PREFIX || '!').trim() || '!';

const DATA_FILE = path.join(__dirname, 'bot-data.json');

const DEFAULT_DATA = {
  botEnabled: true,
  jailRoleName: 'Jailed',
  appealCategoryName: 'Jail Appeals',
  customCommands: {
    ping: {
      response: 'Pong! Bot systems are online and running.',
      adminOnly: false
    },
    rules: {
      response: 'Follow all server rules, avoid spam, and treat everyone with respect.',
      adminOnly: false
    }
  },
  cases: []
};

function createInitialData() {
  return {
    botEnabled: DEFAULT_DATA.botEnabled,
    jailRoleName: DEFAULT_DATA.jailRoleName,
    appealCategoryName: DEFAULT_DATA.appealCategoryName,
    customCommands: { ...DEFAULT_DATA.customCommands },
    cases: []
  };
}

function loadState() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const initial = createInitialData();
      fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }

    const rawText = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(rawText);

    return {
      botEnabled:
        typeof parsed.botEnabled === 'boolean'
          ? parsed.botEnabled
          : DEFAULT_DATA.botEnabled,
      jailRoleName:
        typeof parsed.jailRoleName === 'string' && parsed.jailRoleName.trim()
          ? parsed.jailRoleName.trim()
          : DEFAULT_DATA.jailRoleName,
      appealCategoryName:
        typeof parsed.appealCategoryName === 'string' &&
        parsed.appealCategoryName.trim()
          ? parsed.appealCategoryName.trim()
          : DEFAULT_DATA.appealCategoryName,
      customCommands: {
        ...DEFAULT_DATA.customCommands,
        ...(parsed.customCommands && typeof parsed.customCommands === 'object'
          ? parsed.customCommands
          : {})
      },
      cases: Array.isArray(parsed.cases) ? parsed.cases : []
    };
  } catch (error) {
    console.error('Error loading bot-data.json:', error);
    return createInitialData();
  }
}

function saveState() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (error) {
    console.error('Error saving bot-data.json:', error);
  }
}

const state = loadState();

function logCase({ type, guild, moderator, target, reason }) {
  const entry = {
    id: `CASE-${Date.now().toString().slice(-6)}`,
    timestamp: new Date().toISOString(),
    type: type || 'INFO',
    guild: guild || 'System',
    moderator: moderator || 'System',
    target: target || 'N/A',
    reason: reason || 'No reason provided'
  };

  state.cases.unshift(entry);
  if (state.cases.length > 250) {
    state.cases = state.cases.slice(0, 250);
  }
  saveState();
  return entry;
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

async function ensureJailRole(guild) {
  let role = guild.roles.cache.find(
    (r) => r.name.toLowerCase() === state.jailRoleName.toLowerCase()
  );

  if (!role) {
    role = await guild.roles.create({
      name: state.jailRoleName,
      color: '#DC2626',
      reason: 'Automatic custom Jail role created by bot'
    });
  }

  for (const [, channel] of guild.channels.cache) {
    if (
      channel.type === ChannelType.GuildText ||
      channel.type === ChannelType.GuildAnnouncement ||
      channel.type === ChannelType.GuildForum
    ) {
      try {
        await channel.permissionOverwrites.edit(role, {
          ViewChannel: false,
          SendMessages: false
        });
      } catch {
        // Skip channels where permissions cannot be modified
      }
    }
  }

  return role;
}

async function openAppealTicket(guild, member, reason, caseId) {
  let category = guild.channels.cache.find(
    (c) =>
      c.type === ChannelType.GuildCategory &&
      c.name.toLowerCase() === state.appealCategoryName.toLowerCase()
  );

  if (!category) {
    category = await guild.channels.create({
      name: state.appealCategoryName,
      type: ChannelType.GuildCategory
    });
  }

  const cleanName =
    member.user.username
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '')
      .slice(0, 14) || 'member';

  const ticketChannel = await guild.channels.create({
    name: `appeal-${cleanName}-${caseId.slice(-4).toLowerCase()}`,
    type: ChannelType.GuildText,
    parent: category.id,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionsBitField.Flags.ViewChannel]
      },
      {
        id: member.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ReadMessageHistory
        ]
      },
      {
        id: client.user.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
          PermissionsBitField.Flags.ManageChannels
        ]
      }
    ]
  });

  const embed = new EmbedBuilder()
    .setTitle('Jail Appeal Ticket')
    .setColor('#EF4444')
    .addFields(
      { name: 'Member', value: `${member.user.tag} (${member.id})`, inline: false },
      { name: 'Case ID', value: caseId, inline: true },
      { name: 'Reason', value: reason, inline: false }
    )
    .setTimestamp();

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`appeal_approve_${member.id}`)
      .setLabel('Approve Appeal')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`appeal_reject_${member.id}`)
      .setLabel('Reject Appeal')
      .setStyle(ButtonStyle.Danger)
  );

  await ticketChannel.send({
    content: `<@${member.id}> — Only you and authorized staff can access this appeal ticket. Submit your appeal here.`,
    embeds: [embed],
    components: [buttons]
  });

  return ticketChannel;
}

client.once('ready', () => {
  console.log(`Bot online as ${client.user.tag}`);
  logCase({
    type: 'BOT_ONLINE',
    guild: 'System',
    moderator: 'System',
    target: client.user.tag,
    reason: 'Discord gateway connected'
  });
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;

  const isApprove = interaction.customId.startsWith('appeal_approve_');
  const isReject = interaction.customId.startsWith('appeal_reject_');

  if (!isApprove && !isReject) return;

  const targetUserId = interaction.customId.split('_').pop();

  if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ModerateMembers)) {
    return interaction.reply({
      content: 'You need Moderate Members permission to handle appeal tickets.',
      ephemeral: true
    });
  }

  const targetMember = await interaction.guild.members
    .fetch(targetUserId)
    .catch(() => null);
  const jailRole = interaction.guild.roles.cache.find(
    (r) => r.name.toLowerCase() === state.jailRoleName.toLowerCase()
  );

  if (isApprove) {
    if (targetMember && jailRole && targetMember.roles.cache.has(jailRole.id)) {
      await targetMember.roles.remove(
        jailRole,
        `Appeal approved by ${interaction.user.tag}`
      );
    }

    logCase({
      type: 'UNJAIL',
      guild: interaction.guild.name,
      moderator: interaction.user.tag,
      target: targetMember ? `${targetMember.user.tag} (${targetMember.id})` : targetUserId,
      reason: 'Appeal approved'
    });

    await interaction.update({
      content: `Appeal approved by ${interaction.user.tag}. Jail role removed.`,
      components: []
    });
  } else {
    logCase({
      type: 'APPEAL_REJECTED',
      guild: interaction.guild.name,
      moderator: interaction.user.tag,
      target: targetMember ? `${targetMember.user.tag} (${targetMember.id})` : targetUserId,
      reason: 'Appeal rejected'
    });

    await interaction.update({
      content: `Appeal rejected by ${interaction.user.tag}. Jail role remains active.`,
      components: []
    });
  }
});

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild) return;
  if (!state.botEnabled) return;
  if (!message.content.startsWith(PREFIX)) return;

  const withoutPrefix = message.content.slice(PREFIX.length).trim();
  if (!withoutPrefix) return;

  const parts = withoutPrefix.split(/\s+/);
  const cmd = (parts.shift() || '').toLowerCase();

  const hasMod = message.member?.permissions.has(
    PermissionsBitField.Flags.ModerateMembers
  );
  const hasAdmin = message.member?.permissions.has(
    PermissionsBitField.Flags.Administrator
  );

  if (cmd === 'help') {
    const customNames = Object.keys(state.customCommands).map((k) => `${PREFIX}${k}`);
    return message.reply(
      [
        '**Bot Commands:**',
        `• \`${PREFIX}kick @user [reason]\` — Kick a member`,
        `• \`${PREFIX}ban @user [reason]\` — Ban a member`,
        `• \`${PREFIX}mute @user <minutes> [reason]\` — Timeout a member`,
        `• \`${PREFIX}jail @user [reason]\` — Give Jail role and open private appeal ticket`,
        `• \`${PREFIX}unjail @user [reason]\` — Remove Jail role`,
        `• \`${PREFIX}addcmd <name> <reply>\` — Create/update custom command (Admin)`,
        `• \`${PREFIX}delcmd <name>\` — Delete custom command (Admin)`,
        `• \`${PREFIX}cases [count]\` — Show recent cases`,
        `• \`${PREFIX}year\` — Show current year`,
        `• **Custom Commands:** ${customNames.length ? customNames.join(', ') : 'None'}`
      ].join('\n')
    );
  }

  if (cmd === 'year') {
    return message.reply(`Current year: **${new Date().getFullYear()}**`);
  }

  if (cmd === 'kick') {
    if (!hasMod) return message.reply('Missing permission: Moderate Members.');
    const member = message.mentions.members.first();
    if (!member) return message.reply(`Usage: \`${PREFIX}kick @user [reason]\``);
    if (!member.kickable) return message.reply('Cannot kick this member due to role hierarchy.');

    const reason = parts.slice(1).join(' ') || 'No reason provided';
    await member.kick(reason);

    const record = logCase({
      type: 'KICK',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${member.user.tag} (${member.id})`,
      reason
    });

    return message.reply(`Kicked **${member.user.tag}** (${record.id}) — ${reason}`);
  }

  if (cmd === 'ban') {
    if (!hasMod) return message.reply('Missing permission: Moderate Members.');
    const member = message.mentions.members.first();
    if (!member) return message.reply(`Usage: \`${PREFIX}ban @user [reason]\``);
    if (!member.bannable) return message.reply('Cannot ban this member due to role hierarchy.');

    const reason = parts.slice(1).join(' ') || 'No reason provided';
    await member.ban({ reason });

    const record = logCase({
      type: 'BAN',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${member.user.tag} (${member.id})`,
      reason
    });

    return message.reply(`Banned **${member.user.tag}** (${record.id}) — ${reason}`);
  }

  if (cmd === 'mute') {
    if (!hasMod) return message.reply('Missing permission: Moderate Members.');
    const member = message.mentions.members.first();
    const minutes = Number.parseInt(parts[1], 10);

    if (!member || Number.isNaN(minutes) || minutes <= 0) {
      return message.reply(`Usage: \`${PREFIX}mute @user <minutes> [reason]\``);
    }

    const reason = parts.slice(2).join(' ') || 'Muted by moderator';
    const ms = Math.min(minutes, 40320) * 60 * 1000;
    await member.timeout(ms, reason);

    const record = logCase({
      type: 'MUTE',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${member.user.tag} (${member.id})`,
      reason: `${minutes}m — ${reason}`
    });

    return message.reply(`Muted **${member.user.tag}** for ${minutes} minute(s) (${record.id}).`);
  }

  if (cmd === 'jail') {
    if (!hasMod) return message.reply('Missing permission: Moderate Members.');
    const member = message.mentions.members.first();
    if (!member) return message.reply(`Usage: \`${PREFIX}jail @user [reason]\``);

    const reason = parts.slice(1).join(' ') || 'Jailed by moderator';

    try {
      const jailRole = await ensureJailRole(message.guild);
      await member.roles.add(jailRole, reason);

      const record = logCase({
        type: 'JAIL',
        guild: message.guild.name,
        moderator: message.author.tag,
        target: `${member.user.tag} (${member.id})`,
        reason
      });

      const ticket = await openAppealTicket(message.guild, member, reason, record.id);

      return message.reply(
        `Jailed **${member.user.tag}** (${record.id}). Private appeal ticket: <#${ticket.id}>`
      );
    } catch (error) {
      console.error('Jail error:', error);
      return message.reply(`Jail failed: ${error.message}`);
    }
  }

  if (cmd === 'unjail') {
    if (!hasMod) return message.reply('Missing permission: Moderate Members.');
    const member = message.mentions.members.first();
    if (!member) return message.reply(`Usage: \`${PREFIX}unjail @user [reason]\``);

    const reason = parts.slice(1).join(' ') || 'Unjailed by moderator';
    const jailRole = message.guild.roles.cache.find(
      (r) => r.name.toLowerCase() === state.jailRoleName.toLowerCase()
    );

    if (jailRole && member.roles.cache.has(jailRole.id)) {
      await member.roles.remove(jailRole, reason);
    }

    const record = logCase({
      type: 'UNJAIL',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${member.user.tag} (${member.id})`,
      reason
    });

    return message.reply(`Unjailed **${member.user.tag}** (${record.id}).`);
  }

  if (cmd === 'addcmd') {
    if (!hasAdmin) return message.reply('Missing permission: Administrator.');
    const cmdName = (parts[0] || '').toLowerCase().replace(/^!+/, '');
    const replyText = parts.slice(1).join(' ').trim();

    if (!cmdName || !replyText) {
      return message.reply(`Usage: \`${PREFIX}addcmd <name> <reply>\``);
    }

    state.customCommands[cmdName] = {
      response: replyText,
      adminOnly: false
    };
    saveState();

    logCase({
      type: 'CUSTOM_CMD_ADD',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${PREFIX}${cmdName}`,
      reason: replyText.slice(0, 120)
    });

    return message.reply(`Custom command \`${PREFIX}${cmdName}\` saved.`);
  }

  if (cmd === 'delcmd') {
    if (!hasAdmin) return message.reply('Missing permission: Administrator.');
    const cmdName = (parts[0] || '').toLowerCase().replace(/^!+/, '');

    if (!cmdName || !state.customCommands[cmdName]) {
      return message.reply('Custom command not found.');
    }

    delete state.customCommands[cmdName];
    saveState();

    logCase({
      type: 'CUSTOM_CMD_DEL',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${PREFIX}${cmdName}`,
      reason: 'Deleted custom command'
    });

    return message.reply(`Custom command \`${PREFIX}${cmdName}\` removed.`);
  }

  if (cmd === 'cases') {
    const limit = Math.min(Math.max(Number.parseInt(parts[0], 10) || 5, 1), 15);
    const recent = state.cases.slice(0, limit);
    if (!recent.length) return message.reply('No cases logged yet.');

    const lines = recent.map(
      (c) => `• **${c.id}** [${c.type}] — ${c.target} (${c.reason})`
    );
    return message.reply(`**Recent Cases:**\n${lines.join('\n')}`);
  }

  const customCommand = state.customCommands[cmd];
  if (customCommand) {
    if (customCommand.adminOnly && !hasAdmin) {
      return message.reply('This command is restricted to administrators.');
    }
    return message.reply(customCommand.response);
  }
});

// Express Server & Control API
const app = express();
app.use(express.json());
app.use(express.static(__dirname));

function verifyOwner(req, res, next) {
  const provided =
    req.headers['x-owner-passcode'] || req.body?.passcode || req.query?.passcode;
  if (!provided || String(provided).trim() !== OWNER_PASSCODE) {
    return res.status(401).json({ authenticated: false, error: 'Invalid passcode.' });
  }
  return next();
}

app.post('/api/auth', (req, res) => {
  const provided = String(req.body?.passcode || '').trim();
  if (provided && provided === OWNER_PASSCODE) {
    return res.json({ authenticated: true });
  }
  return res.status(401).json({ authenticated: false, error: 'Invalid passcode.' });
});

app.get('/api/status', (req, res) => {
  const guilds = client.guilds.cache.map((guild) => ({
    id: guild.id,
    name: guild.name,
    memberCount: guild.memberCount || 0
  }));

  res.json({
    online: client.isReady(),
    botTag: client.user ? client.user.tag : 'Connecting...',
    botEnabled: state.botEnabled,
    prefix: PREFIX,
    jailRoleName: state.jailRoleName,
    appealCategoryName: state.appealCategoryName,
    uptimeSeconds: Math.floor(process.uptime()),
    currentYear: new Date().getFullYear(),
    serverTime: new Date().toISOString(),
    guildCount: guilds.length,
    guilds,
    customCommands: state.customCommands,
    cases: state.cases.slice(0, 50)
  });
});

app.post('/api/settings', verifyOwner, (req, res) => {
  const { botEnabled, jailRoleName, appealCategoryName } = req.body || {};

  if (typeof botEnabled === 'boolean') {
    state.botEnabled = botEnabled;
  }
  if (typeof jailRoleName === 'string' && jailRoleName.trim()) {
    state.jailRoleName = jailRoleName.trim();
  }
  if (typeof appealCategoryName === 'string' && appealCategoryName.trim()) {
    state.appealCategoryName = appealCategoryName.trim();
  }

  saveState();

  logCase({
    type: 'SETTINGS_UPDATE',
    guild: 'Dashboard',
    moderator: 'Owner',
    target: 'Bot Settings',
    reason: `botEnabled=${state.botEnabled}, jailRole=${state.jailRoleName}`
  });

  res.json({
    ok: true,
    botEnabled: state.botEnabled,
    jailRoleName: state.jailRoleName,
    appealCategoryName: state.appealCategoryName
  });
});

app.post('/api/commands', verifyOwner, (req, res) => {
  const rawName = String(req.body?.name || '').trim().toLowerCase().replace(/^!+/, '');
  const response = String(req.body?.response || '').trim();
  const adminOnly = Boolean(req.body?.adminOnly);

  if (!rawName || !response) {
    return res.status(400).json({ error: 'Command name and response are required.' });
  }

  state.customCommands[rawName] = { response, adminOnly };
  saveState();

  logCase({
    type: 'CUSTOM_CMD_ADD',
    guild: 'Dashboard',
    moderator: 'Owner',
    target: `${PREFIX}${rawName}`,
    reason: response.slice(0, 120)
  });

  res.json({ ok: true, customCommands: state.customCommands });
});

app.delete('/api/commands/:name', verifyOwner, (req, res) => {
  const cmdName = String(req.params.name || '').trim().toLowerCase().replace(/^!+/, '');

  if (!cmdName || !state.customCommands[cmdName]) {
    return res.status(404).json({ error: 'Command not found.' });
  }

  delete state.customCommands[cmdName];
  saveState();

  logCase({
    type: 'CUSTOM_CMD_DEL',
    guild: 'Dashboard',
    moderator: 'Owner',
    target: `${PREFIX}${cmdName}`,
    reason: 'Deleted from dashboard'
  });

  res.json({ ok: true, customCommands: state.customCommands });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

if (!DISCORD_TOKEN) {
  console.error('DISCORD_TOKEN is missing in environment variables.');
} else {
  client.login(DISCORD_TOKEN).catch((err) => {
    console.error('Discord login failed:', err);
  });
}
