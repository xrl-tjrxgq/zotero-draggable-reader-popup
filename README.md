# 阅读弹窗拖拽（Draggable Reader Popup）
[![Zotero 中文社区 · 已收录](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/)
让 Zotero 阅读器里的浮窗可以拖拽移动，选中文字时不再挡住正文。

<!--
上架 Zotero 中文社区插件商店后，取消下面这行注释：
[![Zotero 中文社区 · 已收录](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/)
-->

## 功能

- **可拖拽浮窗**：选中文字后的选区弹窗、注释弹窗、链接/引文悬停预览弹窗，顶部都会出现一条拖拽条。
- **位置记忆**：拖动一次后，当前阅读器标签内同类弹窗会固定在这个位置，再选中别处文字也不会弹回选区上方。
- **双击复位**：双击拖拽条即可取消记忆，让弹窗恢复跟随选区。
- **边界约束**：弹窗会被限制在阅读区范围内，不会被拖出可视区域。
- **无侵入**：不修改 PDF、笔记或 Zotero 数据库，只调整浮窗显示位置。

## 安装

从 [Releases](https://github.com/xrl-tjrxgq/zotero-draggable-reader-popup/releases/latest) 下载最新的 `draggable-reader-popup.xpi`，然后：

1. 打开 Zotero → **工具 → 插件**。
2. 点击右上角齿轮 → **Install Add-on From File…（从文件安装插件）**。
3. 选择 `draggable-reader-popup.xpi`，确认安装后重启 Zotero。

## 使用

- 选中文字后，弹窗顶部会出现一条浅灰色拖拽条（鼠标移上去会变成抓手光标）。
- 按住拖拽条拖动，松手后弹窗就固定在你放的位置。
- **双击拖拽条**：取消位置记忆，让弹窗恢复跟随选区。
- 位置只在当前打开的阅读器标签内记忆，关闭标签后重置。

## 兼容性

- 支持 **Zotero 10.0.x 与 11.0.x**。
- 已在 Windows 上的 Zotero 10.0.8 验证；Zotero 11.0 基于其阅读器实现完成适配，macOS / Linux 尚未完整验收。
- 经测试，与Translate for Zotero，Deepseek Copliot等插件兼容

## 隐私

- 插件不联网，不收集或上传任何文献、笔记或使用数据。
- 默认不写日志。如需排查问题，可在 Zotero 的 Config Editor 中把
  `extensions.zotero.draggableReaderPopup.debug` 设为 `true`，日志会写到
  Zotero 数据目录下的 `draggable-popup.log`。

## 开发与打包

源码在 `draggable-reader-popup/` 目录。修改后在本目录运行：

```bash
python build.py
```

会生成 `draggable-reader-popup.xpi`。

## 许可证

[MIT](LICENSE)
