const { Client, GatewayIntentBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits } = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
  ],
});

const PREFIX = ".";
const OWNER_IDS = ["1205533516889329718", "1483891443062931580"];
const MUTE_ROLE_ID = "1576413426375196783";
const PURGE_ROLE_ID = "1576413426375196783";
const WHITE = 0xffffff;

const xpData = {};
const cooldowns = {};
const autoRoles = {};
const ticketSetupSessions = {};
const XP_COOLDOWN = 60000;

function parseDuration(str) {
  const regex = /(\d+)(d|h|m|s)/g;
  let ms = 0;
  let match;
  while ((match = regex.exec(str)) !== null) {
    const val = parseInt(match[1]);
    const unit = match[2];
    if (unit === "d") ms += val * 86400000;
    if (unit === "h") ms += val * 3600000;
    if (unit === "m") ms += val * 60000;
    if (unit === "s") ms += val * 1000;
  }
  return ms;
}

function formatDuration(ms) {
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s) parts.push(`${s}s`);
  return parts.join(" ") || "0s";
}

function xpForLevel(level) {
  return Math.floor(100 * Math.pow(1.5, level - 1));
}

function getXPForLevelTotal(level) {
  let total = 0;
  for (let i = 1; i < level; i++) total += xpForLevel(i);
  return total;
}

function getLevelFromXP(xp) {
  let level = 1;
  let total = 0;
  while (true) {
    const needed = xpForLevel(level);
    if (total + needed > xp) break;
    total += needed;
    level++;
  }
  return { level, currentXP: xp - getXPForLevelTotal(level), neededXP: xpForLevel(level) };
}

function getUserXP(guildId, userId) {
  if (!xpData[guildId]) xpData[guildId] = {};
  if (!xpData[guildId][userId]) xpData[guildId][userId] = 0;
  return xpData[guildId][userId];
}

function addUserXP(guildId, userId, amount) {
  if (!xpData[guildId]) xpData[guildId] = {};
  if (!xpData[guildId][userId]) xpData[guildId][userId] = 0;
  xpData[guildId][userId] += amount;
}

function setUserXP(guildId, userId, amount) {
  if (!xpData[guildId]) xpData[guildId] = {};
  xpData[guildId][userId] = amount;
}

function isOwner(userId) {
  return OWNER_IDS.includes(userId);
}

function hasMuteAccess(member) {
  return member.roles.cache.has(MUTE_ROLE_ID) || isOwner(member.id);
}

function hasPurgeAccess(member) {
  return member.roles.cache.has(PURGE_ROLE_ID) || isOwner(member.id);
}

function generateBar(current, needed) {
  const filled = Math.round((current / needed) * 10);
  const empty = 10 - filled;
  return "█".repeat(filled) + "░".repeat(empty);
}

function resolveEmojis(text, guild) {
  return text.replace(/:([a-zA-Z0-9_]+):/g, (match, name) => {
    const emoji = guild.emojis.cache.find(e => e.name === name);
    return emoji ? emoji.toString() : match;
  });
}

client.on("ready", () => {
  console.log(`Indicia is online as ${client.user.tag}`);
});

client.on("guildMemberAdd", async (member) => {
  const guildId = member.guild.id;
  if (!autoRoles[guildId]) return;
  const role = member.guild.roles.cache.get(autoRoles[guildId]);
  if (role) member.roles.add(role).catch(() => {});
});

client.on("interactionCreate", async (interaction) => {
  if (interaction.isButton()) {
    const { customId, guild, member, channel } = interaction;

    if (customId === "ticket_submit") {
      const session = ticketSetupSessions[member.id];
      if (!session) return interaction.reply({ content: "Session expired. Run .ticketadd again.", ephemeral: true });

      const resolvedText = resolveEmojis(session.embedText, guild);

      const ticketEmbed = new EmbedBuilder()
        .setColor(WHITE)
        .setDescription(resolvedText)
        .setTimestamp();

      const openRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("ticket_open")
          .setLabel("Open Ticket")
          .setStyle(ButtonStyle.Success)
          .setEmoji("🎫")
      );

      await channel.send({ embeds: [ticketEmbed], components: [openRow] });
      await interaction.message.delete().catch(() => {});
      delete ticketSetupSessions[member.id];
      return interaction.reply({ content: "Ticket panel created successfully.", ephemeral: true });
    }

    if (customId === "ticket_cancel") {
      delete ticketSetupSessions[member.id];
      await interaction.message.delete().catch(() => {});
      return interaction.reply({ content: "Ticket setup cancelled.", ephemeral: true });
    }

    if (customId === "ticket_open") {
      const existingChannel = guild.channels.cache.find(
        c => c.name === `ticket-${member.user.username.toLowerCase().replace(/[^a-z0-9]/g, "")}` && c.type === ChannelType.GuildText
      );

      if (existingChannel) {
        return interaction.reply({ content: `You already have an open ticket: ${existingChannel}`, ephemeral: true });
      }

      try {
        const ticketChannel = await guild.channels.create({
          name: `ticket-${member.user.username.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
          type: ChannelType.GuildText,
          permissionOverwrites: [
            {
              id: guild.roles.everyone,
              deny: [PermissionFlagsBits.ViewChannel],
            },
            {
              id: member.id,
              allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
            },
            {
              id: client.user.id,
              allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels],
            },
          ],
        });

        const closeRow = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("ticket_close")
            .setLabel("Close Ticket")
            .setStyle(ButtonStyle.Danger)
            .setEmoji("🔒")
        );

        const ticketOpenEmbed = new EmbedBuilder()
          .setColor(WHITE)
          .setTitle("Ticket Opened")
          .setDescription(`Welcome ${member}, support will be with you shortly.\nClick the button below to close this ticket.`)
          .setTimestamp();

        await ticketChannel.send({ content: `${member}`, embeds: [ticketOpenEmbed], components: [closeRow] });
        return interaction.reply({ content: `Your ticket has been created: ${ticketChannel}`, ephemeral: true });
      } catch {
        return interaction.reply({ content: "Failed to create ticket channel. Check my permissions.", ephemeral: true });
      }
    }

    if (customId === "ticket_close") {
      const confirmRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("ticket_confirm_close")
          .setLabel("Confirm Close")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId("ticket_deny_close")
          .setLabel("Cancel")
          .setStyle(ButtonStyle.Secondary)
      );

      return interaction.reply({ content: "Are you sure you want to close this ticket?", components: [confirmRow], ephemeral: true });
    }

    if (customId === "ticket_confirm_close") {
      await interaction.reply({ content: "Closing ticket...", ephemeral: true });
      setTimeout(() => channel.delete().catch(() => {}), 2000);
    }

    if (customId === "ticket_deny_close") {
      return interaction.reply({ content: "Ticket close cancelled.", ephemeral: true });
    }
  }
});

client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild) return;

  const guildId = message.guild.id;
  const userId = message.author.id;
  const now = Date.now();
  const isCommand = message.content.startsWith(PREFIX);

  if (ticketSetupSessions[userId] && ticketSetupSessions[userId].waitingForText && !isCommand) {
    ticketSetupSessions[userId].embedText = message.content;
    ticketSetupSessions[userId].waitingForText = false;

    await message.delete().catch(() => {});

    const resolvedText = resolveEmojis(message.content, message.guild);

    const previewEmbed = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle("Ticket Panel Preview")
      .setDescription(resolvedText)
      .setFooter({ text: "Press Submit to publish or Cancel to discard" })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ticket_submit")
        .setLabel("Submit")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("ticket_cancel")
        .setLabel("Cancel")
        .setStyle(ButtonStyle.Danger)
    );

    return message.channel.send({ embeds: [previewEmbed], components: [row] });
  }

  if (!isCommand) {
    if (!cooldowns[userId] || now - cooldowns[userId] > XP_COOLDOWN) {
      const xpGain = Math.floor(Math.random() * 10) + 15;
      const oldXP = getUserXP(guildId, userId);
      const oldLevel = getLevelFromXP(oldXP).level;
      addUserXP(guildId, userId, xpGain);
      const newXP = getUserXP(guildId, userId);
      const newLevel = getLevelFromXP(newXP).level;
      cooldowns[userId] = now;

      if (newLevel > oldLevel) {
        const embed = new EmbedBuilder()
          .setColor(WHITE)
          .setTitle("Level Up!")
          .setDescription(`${message.author} reached **Level ${newLevel}** 🎉`)
          .setTimestamp();
        message.channel.send({ embeds: [embed] });
      }
    }
    return;
  }

  const args = message.content.slice(PREFIX.length).trim().split(/ +/);
  const command = args.shift().toLowerCase();

  if (command === "help") {
    const embed = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle("Indicia — Command List")
      .setDescription("All available commands for Indicia")
      .addFields(
        { name: ".help", value: "Shows this menu", inline: false },
        { name: ".xp [@user]", value: "Check your XP and level", inline: false },
        { name: ".leaderboard", value: "Shows top 10 users by XP", inline: false },
        { name: ".ban @user [reason]", value: "Bans a user from the server", inline: false },
        { name: ".softban @user [reason]", value: "Bans then unbans to delete messages", inline: false },
        { name: ".mute @user <duration> [reason]", value: "Times out a user e.g. .mute @user 1h30m reason", inline: false },
        { name: ".purge <amount>", value: "Deletes 1-100 messages from the channel", inline: false },
        { name: ".setxp @user <amount>", value: "Sets a user XP manually", inline: false },
        { name: ".autoroleset @role", value: "Sets role to give to members on join", inline: false },
        { name: ".ticketadd", value: "Creates a ticket panel in the current channel", inline: false },
      )
      .setFooter({ text: "Indicia Moderation System" })
      .setTimestamp();
    return message.channel.send({ embeds: [embed] });
  }

  if (command === "xp") {
    const target = message.mentions.users.first() || message.author;
    const totalXP = getUserXP(guildId, target.id);
    const { level, currentXP, neededXP } = getLevelFromXP(totalXP);
    const progressBar = generateBar(currentXP, neededXP);
    const embed = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle(`${target.username}'s XP`)
      .addFields(
        { name: "Level", value: `${level}`, inline: true },
        { name: "Total XP", value: `${totalXP}`, inline: true },
        { name: "Progress", value: `${currentXP} / ${neededXP} XP\n${progressBar}`, inline: false },
      )
      .setThumbnail(target.displayAvatarURL())
      .setTimestamp();
    return message.channel.send({ embeds: [embed] });
  }

  if (command === "ban") {
    if (!isOwner(userId)) return message.reply("You don't have permission to use this command.");
    const target = message.mentions.members.first();
    if (!target) return message.reply("Mention a user to ban.");
    const reason = args.slice(1).join(" ") || "No reason provided";
    try {
      await target.ban({ reason });
      const embed = new EmbedBuilder()
        .setColor(WHITE)
        .setTitle("User Banned")
        .addFields(
          { name: "User", value: `${target.user.tag}`, inline: true },
          { name: "Reason", value: reason, inline: true },
          { name: "Moderator", value: message.author.tag, inline: true },
        )
        .setTimestamp();
      message.channel.send({ embeds: [embed] });
    } catch {
      message.reply("Failed to ban that user. Check my role position.");
    }
  }

  if (command === "softban") {
    if (!isOwner(userId)) return message.reply("You don't have permission to use this command.");
    const target = message.mentions.members.first();
    if (!target) return message.reply("Mention a user to softban.");
    const reason = args.slice(1).join(" ") || "No reason provided";
    try {
      await target.ban({ deleteMessageSeconds: 604800, reason });
      await message.guild.members.unban(target.id, "Softban unban");
      const embed = new EmbedBuilder()
        .setColor(WHITE)
        .setTitle("User Softbanned")
        .addFields(
          { name: "User", value: `${target.user.tag}`, inline: true },
          { name: "Reason", value: reason, inline: true },
          { name: "Moderator", value: message.author.tag, inline: true },
        )
        .setTimestamp();
      message.channel.send({ embeds: [embed] });
    } catch {
      message.reply("Failed to softban. Check my role position.");
    }
  }

  if (command === "mute") {
    if (!hasMuteAccess(message.member)) return message.reply("You don't have permission to use this command.");
    const target = message.mentions.members.first();
    if (!target) return message.reply("Usage: .mute @user <duration> [reason]");
    const durationStr = args[1];
    if (!durationStr) return message.reply("Provide a duration e.g. 1h30m, 20m, 2d");
    const ms = parseDuration(durationStr);
    if (!ms) return message.reply("Invalid duration format. Use combinations of d/h/m/s e.g. 1h30m");
    if (ms > 2419200000) return message.reply("Max timeout duration is 28 days.");
    const reason = args.slice(2).join(" ") || "No reason provided";
    try {
      await target.timeout(ms, reason);
      const embed = new EmbedBuilder()
        .setColor(WHITE)
        .setTitle("User Muted")
        .addFields(
          { name: "User", value: `${target.user.tag}`, inline: true },
          { name: "Duration", value: formatDuration(ms), inline: true },
          { name: "Reason", value: reason, inline: true },
          { name: "Moderator", value: message.author.tag, inline: true },
        )
        .setTimestamp();
      message.channel.send({ embeds: [embed] });
    } catch {
      message.reply("Failed to mute. Make sure I have Moderate Members permission and my role is above theirs.");
    }
  }

  if (command === "purge") {
    if (!hasPurgeAccess(message.member)) return message.reply("You don't have permission to use this command.");
    const amount = parseInt(args[0]);
    if (isNaN(amount) || amount < 1 || amount > 100) return message.reply("Provide a number between 1 and 100.");
    try {
      await message.delete();
      const deleted = await message.channel.bulkDelete(amount, true);
      const embed = new EmbedBuilder()
        .setColor(WHITE)
        .setTitle("Messages Purged")
        .addFields(
          { name: "Deleted", value: `${deleted.size} messages`, inline: true },
          { name: "Moderator", value: message.author.tag, inline: true },
        )
        .setTimestamp();
      const confirm = await message.channel.send({ embeds: [embed] });
      setTimeout(() => confirm.delete().catch(() => {}), 3000);
    } catch {
      message.channel.send("Failed to purge. Messages older than 14 days can't be bulk deleted.");
    }
  }

  if (command === "setxp") {
    if (!isOwner(userId)) return message.reply("You don't have permission to use this command.");
    const target = message.mentions.users.first();
    const amount = parseInt(args[1]);
    if (!target || isNaN(amount)) return message.reply("Usage: .setxp @user <amount>");
    setUserXP(guildId, target.id, amount);
    const { level } = getLevelFromXP(amount);
    const embed = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle("XP Updated")
      .addFields(
        { name: "User", value: `${target.tag}`, inline: true },
        { name: "New XP", value: `${amount}`, inline: true },
        { name: "Level", value: `${level}`, inline: true },
      )
      .setTimestamp();
    message.channel.send({ embeds: [embed] });
  }

  if (command === "autoroleset") {
    if (!isOwner(userId)) return message.reply("You don't have permission to use this command.");
    const role = message.mentions.roles.first();
    if (!role) return message.reply("Mention a role to set as auto-role.");
    autoRoles[guildId] = role.id;
    const embed = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle("Auto Role Set")
      .setDescription(`New members will now receive ${role} on join.`)
      .setTimestamp();
    message.channel.send({ embeds: [embed] });
  }

  if (command === "ticketadd") {
    if (!isOwner(userId)) return message.reply("You don't have permission to use this command.");
    ticketSetupSessions[userId] = { waitingForText: true, embedText: "" };
    const prompt = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle("Ticket Panel Setup")
      .setDescription("Type the message you want to appear in the ticket panel embed.\n\nYou can use server emojis like `:emojiname:` and they will be resolved automatically.")
      .setFooter({ text: "Your next message will be used as the embed text" })
      .setTimestamp();
    return message.channel.send({ embeds: [prompt] });
  }

  if (command === "leaderboard") {
    if (!xpData[guildId] || Object.keys(xpData[guildId]).length === 0) {
      return message.reply("No XP data for this server yet.");
    }
    const sorted = Object.entries(xpData[guildId])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    const medals = ["🥇", "🥈", "🥉"];
    const lines = await Promise.all(
      sorted.map(async ([uid, xp], index) => {
        const { level } = getLevelFromXP(xp);
        let tag = uid;
        try {
          const user = await client.users.fetch(uid);
          tag = user.username;
        } catch {}
        const medal = medals[index] || `**#${index + 1}**`;
        return `${medal} ${tag} — Level ${level} (${xp} XP)`;
      })
    );

    const embed = new EmbedBuilder()
      .setColor(WHITE)
      .setTitle("Indicia Leaderboard 🏆")
      .setDescription(lines.join("\n"))
      .setFooter({ text: "Top 10 users by XP" })
      .setTimestamp();

    return message.channel.send({ embeds: [embed] });
  }
});

client.login(process.env.BOT_TOKEN);
