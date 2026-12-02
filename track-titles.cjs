'use strict';

// The Amakano 3 Windows gallery ties each filename to a numbered title label.
// Verified against Amakano3.pfs: system/table/list_windows.tbl (extra_bgm)
// and pc/ja/extra/bt_bgm01.png through bt_bgm30.png.
const amakano3 = new Map([
  ['bgm_3_01', '彼女は皮肉屋'],
  ['bgm_3_02', 'Joyful Blue Sky'],
  ['bgm_3_03', '優しい優しいオモテナシ'],
  ['bgm_3_04', '高貴な好奇心'],
  ['bgm_3_05', '静寂のまなざし'],
  ['bgm_3_06', '学び舎は今日も平常運転'],
  ['bgm_3_07', 'そぞろ歩いて温泉街'],
  ['bgm_3_08', 'おかえりなさい'],
  ['bgm_3_09', 'Dazzling beach'],
  ['bgm_3_10', '爽夏'],
  ['bgm_3_11', '夕涼みの歩み'],
  ['bgm_3_12', 'やすらぎのひととき'],
  ['bgm_3_13', 'どーなってもいいや（よくない）'],
  ['bgm_3_14', 'ぬくもりを伝えて'],
  ['bgm_3_15', 'ふれあうトキ'],
  ['bgm_3_16', '川面に映る花火'],
  ['bgm_3_17', 'いつか見た夢'],
  ['bgm_3_18', '途切れたイト'],
  ['bgm_3_19', 'あなたへの贈りもの'],
  ['bgm_3_20', 'accumulated time'],
  ['bgm_3_81', '「Q.E.D」short ver.'],
  ['bgm_3_82', '「Q.E.D」inst ver.'],
  ['bgm_3_83', '「ヒトカケラ」short ver.'],
  ['bgm_3_84', '「ヒトカケラ」inst ver.'],
  ['bgm_3_85', '「夢花火」short ver.'],
  ['bgm_3_86', '「夢花火」inst ver.'],
  ['bgm_3_87', '「夏のゆくえ」short ver.'],
  ['bgm_3_88', '「夏のゆくえ」inst ver.'],
  ['bgm_3_89', '「気持ちの呼び名」short ver.'],
  ['bgm_3_90', '「気持ちの呼び名」inst ver.']
]);

// The original BGI release indexes sysgrp.arc/SGMusic labels by the BGM
// number. Its omakemusic._bp supplies a separate order for the rows.
const sakuraLabels = [
  '舞い上がる因果交流のひかり', '色彩力無限', '陽射し入る窓', 'ジムノペディ',
  '花弁となり桜は大いに歌う', '因果的交流の世界', '絵画は歌う', '呼吸の様に筆は踊る',
  '夜の流れはゆっくりと', '瞬間を閉じ込めた永遠', '昼間の絵画達', '音符は歩き出す',
  '優雅な音階', '軽やかに！ 軽やかに！', '遊ぶ絵画', '♪模型',
  '真っ赤な真実', '透明な嘘の花', '心象の中の光', '君の筆は世界を奏でる',
  '見上げた青の果て', '夢の歩みを見上げて', 'ざくざくと散る錆びた夢', '数秒交差',
  'バカはバカのごとく現れる', '紳士ゲェム', '心模型', 'シューマン交響曲第一番的日常',
  '空を舞う月 空を舞う翼', '花弁となり 世界は大いに歌う', '夜空は奏でるだろう', 'ZYPRESSENは櫻に変わる',
  'ありがとう在りし日', '君が立つ大地だ', 'この櫻ノ詩の下', '月の眼球譚',
  '天球の奇蹟', '螺旋に伸びる色彩', '透明な白い日常', '美しい音色で世界が鳴った',
  '風の筆射す春日花抄', '舞い上がる因果交流'
];
const sakuraGalleryOrder = [
  1, 2, 4, 3, 7, 10, 8, 11, 13, 14, 16, 15, 6, 17, 18, 12, 24, 25, 26, 28, 38, 39,
  9, 5, 27, 23, 21, 19, 20, 22, 29, 30, 31, 34, 42, 35, 36, 32, 37, 40, 33, 41
];
const sakuraUta = new Map(sakuraGalleryOrder.map((n) => ['bgm' + String(n).padStart(3, '0'), sakuraLabels[n - 1]]));

// bgm00.ogg matches the opening movie's audio in the original SCORE release.
const crayonTulip = new Map([['bgm00', 'くれよんちゅーりっぷ（OP Short ver.）']]);

function entryCode(track) {
  return (track.EntryPath || track.FileName || '').replace(/\\/g, '/').toLowerCase();
}

function withKnownTitles(gameNames, tracks) {
  if (!Array.isArray(tracks)) return [];
  const names = gameNames.map((name) => String(name || '').normalize('NFKC').trim());
  let titles;
  let belongs;
  if (names.some((name) => /^(?:アマカノ\s*3|甜蜜女友\s*3|amakano\s*3)(?!\d)/i.test(name))) {
    titles = amakano3;
    belongs = (track) => track.ArchiveName?.toLowerCase() === 'amakano3.pfs' &&
      /^sound\/bgm\/[^/]+\.ogg$/.test(entryCode(track));
  } else if (names.some((name) => /^(?:[樱櫻桜]之[诗詩]|サクラノ詩|sakura\s+no\s+uta)/i.test(name))) {
    titles = sakuraUta;
    belongs = (track) => track.ArchiveName?.toLowerCase() === 'data05000.arc' &&
      track.Container === 'BGI2' && /^bgm\d{3}\.ogg$/.test(entryCode(track));
  } else if (names.some((name) => /^くれよんちゅーりっぷ[\s~～]*ちどりとこるり/i.test(name))) {
    titles = crayonTulip;
    belongs = (track) => !track.ArchiveName && track.Container === 'OGG' &&
      Math.abs(track.DurationSeconds - 99.46) < 0.2;
  } else {
    return tracks;
  }

  // Keep the verified in-game listening order, then show the rest of the scanned audio.
  const gallery = new Map();
  const other = [];
  for (const track of tracks) {
    const code = entryCode(track).split('/').pop().replace(/\.ogg$/, '');
    if (track.Kind !== 0 || !belongs(track) || !titles.has(code)) {
      other.push(track);
      continue;
    }
    // Gallery names supersede production notes stored in some audio tags.
    const named = {
      ...track, Title: titles.get(code), TitleSource: titles === crayonTulip ? 'opening' : 'gallery'
    };
    const group = gallery.get(code) || [];
    group.push(named);
    gallery.set(code, group);
  }
  return [...Array.from(titles.keys()).flatMap((code) => gallery.get(code) || []), ...other];
}

module.exports = { withKnownTitles };
