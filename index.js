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

const PORT = process.env.PORT || 3000;
const DISCORD_TOKEN =
  process.env.DISCORD_TOKEN ||
  'MTU3MTExOTM4NjQyNzc4NTI1Ng.GyiEjE.2-epKYJrjrQy7LFeH4QcRVnZheHIKzggWxAPTQ';
const OWNER_PASSCODE = process.env.OWNER_PASSCODE || 'FAHIMDEV-ADMIN';
const PREFIX = process.env.BOT_PREFIX || '!';

const DATA_FILE = path.join(__dirname, 'bot-data.json');

const defaultData = {
  botEnabled: true,
  jailRoleName: 'Jailed',
  appealCategoryName: 'Jail Appeals',
  customCommands: {
    ping: {
      response: 'Pong! Bot systems are online and operational.',
      adminOnly: false
    },
    rules: {
      response: 'Follow server guidelines, avoid spam, and respect all members.',
      adminOnly: false
    }
  },
  cases: []
};

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(defaultData, null, 2));
      return structuredClone(defaultData);
    }
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return {
      ...structuredClone(defaultData),
      ...raw,
      customCommands: {
        ...defaultData.customCommands,
        ...(raw.customCommands || {})
      },
      cases: Array.isArray(raw.cases) ? raw.cases : []
    };
  } catch (err) {
    console.error('Failed to load bot-data.json:', err);
    return structuredClone(defaultData);
  }
}

function saveData() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
  } catch (err) {
    console.error('Failed to save bot-data.json:', err);
  }
}

const state = loadData();

function recordCase(entry) {
  const caseRecord = {
    id: `CASE-${Date.now().toString().slice(-6)}`,
    timestamp: new Date().toISOString(),
    ...entry
  };
  state.cases.unshift(caseRecord);
  if (state.cases.length > 200) {
    state.cases = state.cases.slice(0, 200);
  }
  saveData();
  return caseRecord;
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

async function getOrCreateJailRole(guild) {
  let jailRole = guild.roles.cache.find(
    (r) => r.name.toLowerCase() === state.jailRoleName.toLowerCase()
  );

  if (!jailRole) {
    jailRole = await guild.roles.create({
      name: state.jailRoleName,
      color: '#DC2626',
      reason: 'Created automatically for Jail moderation system'
    });
  }

  for (const [, channel] of guild.channels.cache) {
    if (
      channel.type === ChannelType.GuildText ||
      channel.type === ChannelType.GuildAnnouncement ||
      channel.type === ChannelType.GuildForum
    ) {
      try {
        await channel.permissionOverwrites.edit(jailRole, {
          ViewChannel: false,
          SendMessages: false
        });
      } catch {
        // Skip channels where permissions cannot be edited
      }
    }
  }

  return jailRole;
}

async function createAppealTicketChannel(guild, targetMember, reason, caseId) {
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

  const safeUsername =
    targetMember.user.username
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '')
      .slice(0, 16) || 'user';

  const ticketChannel = await guild.channels.create({
    name: `appeal-${safeUsername}-${caseId.slice(-4).toLowerCase()}`,
    type: ChannelType.GuildText,
    parent: category.id,
    permissionOverwrites: [
      {
        id: guild.roles.everyone.id,
        deny: [PermissionsBitField.Flags.ViewChannel]
      },
      {
        id: targetMember.id,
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
      { name: 'User', value: `${targetMember.user.tag} (${targetMember.id})`, inline: false },
      { name: 'Case ID', value: caseId, inline: true },
      { name: 'Reason', value: reason, inline: false }
    )
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`unjail_approve_${targetMember.id}`)
      .setLabel('Approve Unjail')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`unjail_deny_${targetMember.id}`)
      .setLabel('Keep Jailed')
      .setStyle(ButtonStyle.Danger)
  );

  await ticketChannel.send({
    content: `<@${targetMember.id}> — This is your private appeal channel. Explain your case to the moderators here.`,
    embeds: [embed],
    components: [row]
  });

  return ticketChannel;
}

client.once('ready', () => {
  console.log(`Discord bot logged in as ${client.user.tag}`);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;

  if (
    interaction.customId.startsWith('unjail_approve_') ||
    interaction.customId.startsWith('unjail_deny_')
  ) {
    const isApprove = interaction.customId.startsWith('unjail_approve_');
    const targetId = interaction.customId.split('_').pop();

    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ModerateMembers)) {
      return interaction.reply({
        content: 'Only moderators with Moderate Members permission can decide appeals.',
        ephemeral: true
      });
    }

    const member = await interaction.guild.members.fetch(targetId).catch(() => null);
    const jailRole = interaction.guild.roles.cache.find(
      (r) => r.name.toLowerCase() === state.jailRoleName.toLowerCase()
    );

    if (isApprove) {
      if (member && jailRole && member.roles.cache.has(jailRole.id)) {
        await member.roles.remove(jailRole, `Appeal approved by ${interaction.user.tag}`);
      }
      recordCase({
        type: 'UNJAIL',
        guild: interaction.guild.name,
        moderator: interaction.user.tag,
        target: member ? member.user.tag : targetId,
        reason: 'Appeal approved via ticket button'
      });
      await interaction.update({
        content: `Appeal approved by ${interaction.user.tag}. Jail role removed.`,
        components: []
      });
    } else {
      recordCase({
        type: 'APPEAL_DENIED',
        guild: interaction.guild.name,
        moderator: interaction.user.tag,
        target: member ? member.user.tag : targetId,
        reason: 'Appeal denied via ticket button'
      });
      await interaction.update({
        content: `Appeal reviewed by ${interaction.user.tag}. User remains in jail.`,
        components: []
      });
    }
  }
});

client.on('messageCreate', async (message) => {
  if (message.author.bot || !message.guild) return;
  if (!state.botEnabled) return;
  if (!message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const commandName = (args.shift() || '').toLowerCase();
  if (!commandName) return;

  const isMod = message.member?.permissions.has(PermissionsBitField.Flags.ModerateMembers);
  const isAdmin = message.member?.permissions.has(PermissionsBitField.Flags.Administrator);

  if (commandName === 'help') {
    const customList =
      Object.keys(state.customCommands)
        .map((c) => `${PREFIX}${c}`)
        .join(', ') || 'None';
    return message.reply(
      [
        '**Available Commands:**',
        `• \`${PREFIX}kick @user [reason]\` — Kick a member`,
        `• \`${PREFIX}ban @user [reason]\` — Ban a member`,
        `• \`${PREFIX}mute @user <minutes> [reason]\` — Timeout a member`,
        `• \`${PREFIX}jail @user [reason]\` — Assign Jail role & open private Appeal Ticket`,
        `• \`${PREFIX}unjail @user [reason]\` — Remove Jail role`,
        `• \`${PREFIX}addcmd <name> <response>\` — Add a custom command (Admin)`,
        `• \`${PREFIX}delcmd <name>\` — Delete a custom command (Admin)`,
        `• \`${PREFIX}cases [limit]\` — View recent moderation/bot cases`,
        `• **Custom Commands:** ${customList}`
      ].join('\n')
    );
  }

  if (commandName === 'kick') {
    if (!isMod) return message.reply('You do not have permission to kick members.');
    const target = message.mentions.members.first();
    if (!target) return message.reply(`Usage: \`${PREFIX}kick @user [reason]\``);
    if (!target.kickable) return message.reply('Cannot kick this user (check role hierarchy).');

    const reason = args.slice(1).join(' ') || 'No reason provided';
    await target.kick(reason);
    const c = recordCase({
      type: 'KICK',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${target.user.tag} (${target.id})`,
      reason
    });
    return message.reply(`Kicked **${target.user.tag}** (${c.id}) — Reason: ${reason}`);
  }

  if (commandName === 'ban') {
    if (!isMod) return message.reply('You do not have permission to ban members.');
    const target = message.mentions.members.first();
    if (!target) return message.reply(`Usage: \`${PREFIX}ban @user [reason]\``);
    if (!target.bannable) return message.reply('Cannot ban this user (check role hierarchy).');

    const reason = args.slice(1).join(' ') || 'No reason provided';
    await target.ban({ reason });
    const c = recordCase({
      type: 'BAN',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${target.user.tag} (${target.id})`,
      reason
    });
    return message.reply(`Banned **${target.user.tag}** (${c.id}) — Reason: ${reason}`);
  }

  if (commandName === 'mute') {
    if (!isMod) return message.reply('You do not have permission to mute members.');
    const target = message.mentions.members.first();
    const minutes = parseInt(args[1], 10);
    if (!target || Number.isNaN(minutes) || minutes <= 0) {
      return message.reply(`Usage: \`${PREFIX}mute @user <minutes> [reason]\``);
    }
    const reason = args.slice(2).join(' ') || 'Muted by moderator';
    const durationMs = Math.min(minutes, 40320) * 60 * 1000;
    await target.timeout(durationMs, reason);
    const c = recordCase({
      type: 'MUTE',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${target.user.tag} (${target.id})`,
      reason: `${minutes}m — ${reason}`
    });
    return message.reply(`Muted **${target.user.tag}** for ${minutes} minute(s) (${c.id}).`);
  }

  if (commandName === 'jail') {
    if (!isMod) return message.reply('You do not have permission to jail members.');
    const target = message.mentions.members.first();
    if (!target) return message.reply(`Usage: \`${PREFIX}jail @user [reason]\``);

    const reason = args.slice(1).join(' ') || 'Placed in jail pending review';
    try {
      const jailRole = await getOrCreateJailRole(message.guild);
      await target.roles.add(jailRole, reason);

      const c = recordCase({
        type: 'JAIL',
        guild: message.guild.name,
        moderator: message.author.tag,
        target: `${target.user.tag} (${target.id})`,
        reason
      });

      const ticketChannel = await createAppealTicketChannel(
        message.guild,
        target,
        reason,
        c.id
      );

      return message.reply(
        `Jailed **${target.user.tag}** (${c.id}). Appeal ticket opened: <#${ticketChannel.id}>`
      );
    } catch (err) {
      console.error('Jail error:', err);
      return message.reply(`Failed to jail user: ${err.message}`);
    }
  }

  if (commandName === 'unjail') {
    if (!isMod) return message.reply('You do not have permission to unjail members.');
    const target = message.mentions.members.first();
    if (!target) return message.reply(`Usage: \`${PREFIX}unjail @user [reason]\``);

    const reason = args.slice(1).join(' ') || 'Released from jail';
    const jailRole = message.guild.roles.cache.find(
      (r) => r.name.toLowerCase() === state.jailRoleName.toLowerCase()
    );
    if (jailRole && target.roles.cache.has(jailRole.id)) {
      await target.roles.remove(jailRole, reason);
    }
    const c = recordCase({
      type: 'UNJAIL',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${target.user.tag} (${target.id})`,
      reason
    });
    return message.reply(`Released **${target.user.tag}** from jail (${c.id}).`);
  }

  if (commandName === 'addcmd') {
    if (!isAdmin) return message.reply('Only Administrators can add custom commands.');
    const cmdName = (args[0] || '').toLowerCase().replace(/^!/, '');
    const responseText = args.slice(1).join(' ').trim();
    if (!cmdName || !responseText) {
      return message.reply(`Usage: \`${PREFIX}addcmd <name> <response>\``);
    }
    state.customCommands[cmdName] = {
      response: responseText,
      adminOnly: false
    };
    saveData();
    recordCase({
      type: 'CUSTOM_CMD_ADD',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${PREFIX}${cmdName}`,
      reason: responseText.slice(0, 120)
    });
    return message.reply(`Custom command \`${PREFIX}${cmdName}\` saved.`);
  }

  if (commandName === 'delcmd') {
    if (!isAdmin) return message.reply('Only Administrators can delete custom commands.');
    const cmdName = (args[0] || '').toLowerCase().replace(/^!/, '');
    if (!cmdName || !state.customCommands[cmdName]) {
      return message.reply('Custom command not found.');
    }
    delete state.customCommands[cmdName];
    saveData();
    recordCase({
      type: 'CUSTOM_CMD_DEL',
      guild: message.guild.name,
      moderator: message.author.tag,
      target: `${PREFIX}${cmdName}`,
      reason: 'Deleted custom command'
    });
    return message.reply(`Custom command \`${PREFIX}${cmdName}\` deleted.`);
  }

  if (commandName === 'cases') {
    const count = Math.min(Math.max(parseInt(args[0], 10) || 5, 1), 15);
    const list = state.cases.slice(0, count);
    if (!list.length) return message.reply('No cases recorded yet.');
    const lines = list.map(
      (item) => `• **${item.id}** [${item.type}] — ${item.target} (${item.reason})`
    );
    return message.reply(`**Recent Cases:**\n${lines.join('\n')}`);
  }

  const customCmd = state.customCommands[commandName];
  if (customCmd) {
    if (customCmd.adminOnly && !isAdmin) {
      return message.reply('This custom command is restricted to administrators.');
    }
    return message.reply(customCmd.response);
  }
});

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

function requireOwnerAuth(req, res, next) {
  const token = req.headers['x-owner-passcode'] || req.body?.passcode;
  if (!token || token !== OWNER_PASSCODE) {
    return res.status(401).json({ error: 'Unauthorized: Invalid owner passcode.' });
  }
  next();
}

app.get('/api/status', (req, res) => {
  const guilds = client.guilds.cache.map((g) => ({
    id: g.id,
    name: g.name,
    memberCount: g.memberCount || 0
  }));

  res.json({
    online: client.isReady(),
    botTag: client.user ? client.user.tag : 'Connecting...',
    botEnabled: state.botEnabled,
    hasDiscordToken: Boolean(DISCORD_TOKEN),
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

app.post('/api/auth', (req, res) => {
  const { passcode } = req.body || {};
  if (passcode === OWNER_PASSCODE) {
    return res.json({ authenticated: true });
  }
  return res.status(401).json({ authenticated: false, error: 'Invalid passcode.' });
});

app.post('/api/settings', requireOwnerAuth, (req, res) => {
  const { botEnabled, jailRoleName, appealCategoryName } = req.body || {};
  if (typeof botEnabled === 'boolean') state.botEnabled = botEnabled;
  if (typeof jailRoleName === 'string' && jailRoleName.trim()) {
    state.jailRoleName = jailRoleName.trim();
  }
  if (typeof appealCategoryName === 'string' && appealCategoryName.trim()) {
    state.appealCategoryName = appealCategoryName.trim();
  }
  saveData();
  recordCase({
    type: 'SETTINGS_UPDATE',
    guild: 'Dashboard',
    moderator: 'Owner',
    target: 'Bot Settings',
    reason: `botEnabled=${state.botEnabled}`
  });
  res.json({ ok: true, state });
});

app.post('/api/commands', requireOwnerAuth, (req, res) => {
  const { name, response, adminOnly } = req.body || {};
  const cleanName = (name || '').toLowerCase().trim().replace(/^!/, '');
  if (!cleanName || !response || !String(response).trim()) {
    return res.status(400).json({ error: 'Command name and response are required.' });
  }
  state.customCommands[cleanName] = {
    response: String(response).trim(),
    adminOnly: Boolean(adminOnly)
  };
  saveData();
  recordCase({
    type: 'CUSTOM_CMD_ADD',
    guild: 'Dashboard',
    moderator: 'Owner',
    target: `${PREFIX}${cleanName}`,
    reason: 'Added from control panel'
  });
  res.json({ ok: true, customCommands: state.customCommands });
});

app.delete('/api/commands/:name', requireOwnerAuth, (req, res) => {
  const cleanName = (req.params.name || '').toLowerCase().trim();
  if (!state.customCommands[cleanName]) {
    return res.status(404).json({ error: 'Command not found.' });
  }
  delete state.customCommands[cleanName];
  saveData();
  recordCase({
    type: 'CUSTOM_CMD_DEL',
    guild: 'Dashboard',
    moderator: 'Owner',
    target: `${PREFIX}${cleanName}`,
    reason: 'Deleted from control panel'
  });
  res.json({ ok: true, customCommands: state.customCommands });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Control server running on port ${PORT}`);
});

client.login(DISCORD_TOKEN);
