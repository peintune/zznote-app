/**
 * 编辑器内置的 emoji 表（ED-04，ED-07 抽出）。
 *
 * 单独成文件是因为两边都要用：`extensions.ts` 注册给 Emoji 扩展，
 * `mapping-reverse.ts` 保存时把 emoji 节点还原成 Unicode 字符。
 * 以前反向映射不认识 emoji 节点，输入 `:smile:` 后保存会把它丢掉。
 */

/**
 * 常用 emoji（约 36 个）。
 *
 * 只保留笔记里真会用到的：状态标记、表情、常见符号。
 * **不用 `gitHubEmojis`**——它会 import 整个 `emojibase-data`（49MB 源，打包后约 700KB），
 * 而 emoji 在笔记场景是锦上添花，不值得让主包翻倍。需要完整短码表时改成懒加载。
 *
 * 注意 `EmojiItem` 的形状：`name`（存进节点的属性）+ `emoji` + `shortcodes`（复数）+ `tags`。
 */
export const COMMON_EMOJIS: {
  name: string;
  emoji: string;
  shortcodes: string[];
  tags: string[];
}[] = [
  { name: 'smile', emoji: '😄', shortcodes: ['smile'], tags: ['happy', 'joy'] },
  { name: 'laugh', emoji: '😆', shortcodes: ['laugh'], tags: ['laugh'] },
  { name: 'wink', emoji: '😉', shortcodes: ['wink'], tags: ['wink'] },
  { name: 'thinking', emoji: '🤔', shortcodes: ['thinking'], tags: ['think'] },
  { name: 'thumbsup', emoji: '👍', shortcodes: ['thumbsup', '+1'], tags: ['ok', 'like'] },
  { name: 'thumbsdown', emoji: '👎', shortcodes: ['thumbsdown', '-1'], tags: ['no'] },
  { name: 'clap', emoji: '👏', shortcodes: ['clap'], tags: ['clap'] },
  { name: 'pray', emoji: '🙏', shortcodes: ['pray'], tags: ['thanks'] },
  { name: 'muscle', emoji: '💪', shortcodes: ['muscle'], tags: ['strong'] },
  { name: 'wave', emoji: '👋', shortcodes: ['wave'], tags: ['hi'] },
  { name: 'heart', emoji: '❤️', shortcodes: ['heart'], tags: ['love'] },
  { name: 'broken_heart', emoji: '💔', shortcodes: ['broken_heart'], tags: ['sad'] },
  { name: 'star', emoji: '⭐', shortcodes: ['star'], tags: ['star'] },
  { name: 'sparkles', emoji: '✨', shortcodes: ['sparkles'], tags: ['new'] },
  { name: 'fire', emoji: '🔥', shortcodes: ['fire'], tags: ['hot'] },
  { name: 'rocket', emoji: '🚀', shortcodes: ['rocket'], tags: ['launch'] },
  { name: 'tada', emoji: '🎉', shortcodes: ['tada'], tags: ['party'] },
  { name: 'warning', emoji: '⚠️', shortcodes: ['warning'], tags: ['warn'] },
  { name: 'x', emoji: '❌', shortcodes: ['x'], tags: ['no', 'wrong'] },
  {
    name: 'white_check_mark',
    emoji: '✅',
    shortcodes: ['white_check_mark'],
    tags: ['yes', 'done'],
  },
  { name: 'heavy_check_mark', emoji: '✔️', shortcodes: ['heavy_check_mark'], tags: ['check'] },
  { name: 'question', emoji: '❓', shortcodes: ['question'], tags: ['question'] },
  { name: 'exclamation', emoji: '❗', shortcodes: ['exclamation'], tags: ['important'] },
  { name: 'bulb', emoji: '💡', shortcodes: ['bulb'], tags: ['idea'] },
  { name: 'book', emoji: '📖', shortcodes: ['book'], tags: ['read'] },
  { name: 'memo', emoji: '📝', shortcodes: ['memo'], tags: ['note', 'write'] },
  { name: 'pushpin', emoji: '📌', shortcodes: ['pushpin'], tags: ['pin'] },
  { name: 'paperclip', emoji: '📎', shortcodes: ['paperclip'], tags: ['attach'] },
  { name: 'calendar', emoji: '📅', shortcodes: ['calendar'], tags: ['date'] },
  { name: 'clock', emoji: '🕐', shortcodes: ['clock1'], tags: ['time'] },
  { name: 'link', emoji: '🔗', shortcodes: ['link'], tags: ['link'] },
  { name: 'lock', emoji: '🔒', shortcodes: ['lock'], tags: ['lock'] },
  { name: 'key', emoji: '🔑', shortcodes: ['key'], tags: ['key'] },
  { name: 'mag', emoji: '🔍', shortcodes: ['mag'], tags: ['search'] },
  { name: 'construction', emoji: '🚧', shortcodes: ['construction'], tags: ['wip'] },
  { name: 'bug', emoji: '🐛', shortcodes: ['bug'], tags: ['bug'] },
  { name: 'coffee', emoji: '☕', shortcodes: ['coffee'], tags: ['coffee'] },
];
