# 方向选项模式 · options-first-plugin

给 DeepSeek Harness（DSH）用的工作方式插件：把「先问方向、再动手」变成可开关、可调节的固定流程。

开启后，智能体每遇到一个实质需求，会先用 `options_question` 把可选的路线摆出来（单选 / 多选均可），你选了或写了自己的答案，它再照着往下做；同时把这次需求写成一份可追溯的 brief，拍板结果记进历史，同类需求下次可以直接沿用。

> 目前以本地 bundle 形式安装，未发布 npm。

## 它能做什么

- **问题式追问**：在输入框里的开关打开时，智能体会先弹一页方向选项再动手；你可以勾选项，也可以自己写。
- **强度档位**：`light` / `mid` / `heavy` 三档，控制追问问到什么程度；默认 `heavy`，每个项目各自记忆。
- **意图导航（brief）**：每个需求落一份说明，包含 `goal`、`included`、`excluded`、`deliverables`、`acceptance`、`unresolved` 六个字段。
  - brief 每改一次 `revision` 自动 +1，旧授权同时失效；
  - 只有针对当前 revision 的授权才算数，避免「改完计划还拿着旧放行」。
- **历史沿用**：你拍板后的选择写进 `history.json`；同品类需求再来时，第一问会带「沿用上次那组」。
- **选项模板**：内置几类现成的整页题目（游戏、功能、插件、调试、内容等），一次把某一类的方向全摆出来。模板是可编辑的纯 JSON，改完即读，不用重启。
- **破坏性操作闸门**：对 `rm -rf`、`del /s`、`Remove-Item -Recurse`、`format`、`mkfs`、`git reset --hard`、`DROP` 这类命令会先拦一道，等你确认后再放行。

## 安装

1. 克隆仓库：

   ```bash
   git clone https://github.com/<你的账号>/options-first-plugin.git
   ```

2. 在 DSH 里把克隆下来的整个目录装成本地插件（bundle）：
   - 直接对智能体说「把 &lt;克隆目录&gt; 作为本地 bundle 装进 DSH」，它走 `plugin_manager` 的 `install_bundle`，`target` 指向该目录；
   - 或在 DSH 的插件管理界面里添加本机插件目录。

3. 按 DSH 提示重新加载 / 重启，使插件生效。

安装后在输入框右键能看到「选项」，或直接输入 `/options-first` 验证。

> 注意：`cordis.patch.yml` 里登记的包名是 `@local/options-first`，与 `package.json` 的 `name` 对应。想改包名的话两处要一起改。

## 使用

### 输入框右键「选项」

在聊天输入框上右键 →「选项」，会弹出一页设置：

- 开关（ON / OFF）
- 强度档（`light` / `mid` / `heavy`）
- 按会话覆盖全局设置
- 选项模板的选择与编辑入口

改完当场生效，不用跳走。

### 斜杠命令

| 命令 | 作用 |
|---|---|
| `/options-first on` / `off` / 不带参数 | 开、关、或切换方向选项模式 |
| `/options-first level light\|mid\|heavy` | 设置强度档；也可简写 `/options-first light` |
| `/options-first-status` | 查看当前是 ON 还是 OFF |
| `/options-first-level` | 查看当前强度档 |
| `/options-first-history` | 查看最近几条拍板记录（「沿用上次那组」用的就是它们） |
| `/options-first-stats` | 查看各会话弹过多少页 |
| `/options-first-forget` | 清空历史选择记录（不动开关与计数） |
| `/options-first-template list` | 列出可用模板 |
| `/options-first-template apply <id>` | 本会话套用某个模板（如 `game`），下一次提问整页照它出 |
| `/options-first-template clear` | 取消本会话套用的模板 |
| `/options-first-intent` | 查看本会话的 brief 状态（stage / revision / 授权是否有效） |
| `/options-first-set session level=light` | 设置页底层用的写配置命令；第一段是 `global` 或 `session`，字段支持 `enabled`、`level`、`gate`、`clear` |

### 给智能体的工具

- `options_question`：弹一页方向选项题目（单选 / 多选 / 可自由输入）。
- `options_intent_show`：读本会话的 brief 与当前 revision。
- `options_intent_brief`：写 / 改 brief；revision 自动递增，旧授权自动失效。
- `options_intent_authorize`：按指定 revision 记录用户放行。

## 模板

模板放在插件目录的 `templates.json`，随仓库带了一份默认内容。结构如下：

```json
{
  "version": 1,
  "templates": {
    "game": {
      "label": "游戏开发",
      "note": "一句话说明",
      "questions": [
        {
          "title": "游戏类型",
          "multi": false,
          "options": [
            { "label": "卡牌肉鸽（推荐）", "description": "推荐理由 / 取舍说明" }
          ]
        }
      ]
    }
  }
}
```

- `questions` 里的条目会原样变成 `options_question` 的题目；
- `options[].label` 末尾带「（推荐）」的会被排到第一项；
- 改完保存即生效，下次套用读的就是新文件。

## 运行数据与隐私

开关、档位这类全局状态写在 DSH 数据目录下的 `options-first/state.json`。其余运行数据默认写在插件目录内；若插件目录不可用，则回退到同一个数据目录。这些文件属于个人使用数据，**不要提交到公开仓库**，仓库的 `.gitignore` 已经排除：

- `history.json`：拍板选择历史
- `stats.json`：各会话弹页计数
- `sessions/`：各会话的 brief 与授权
- `state.json`：全局状态（在 DSH 数据目录）
- `*.bak*`：本地备份

`templates.json` 随仓库带一份默认模板，是你的模板配置；如果你在本地改过它，提交前留意别把个人化的模板内容带上去。

源码里不含账号、密钥、个人路径或会话内容；删除本插件不会动你在 DSH 里的其他数据。

## 开发自检

```bash
node --check index.js
node --check client.js
node --check guards.js
node check-command-input.mjs   # 检查所有读 rawInput 的命令都带了 input.hint
```

## 许可

[MIT](./LICENSE)
