# Agent Skills

用于存放可复用的 agent 技能。每个技能独立放在 `skills/<skill-name>/` 中，后续技能继续加入此仓库。

## 技能目录

| 技能 | 用途 |
| --- | --- |
| [where-is-art-oss-maintenance](skills/where-is-art-oss-maintenance/SKILL.md) | 维护名画小程序与 Web 共用的 OSS 资源、作品和画家目录、专题入口、图像黑名单；提供校验、发布准备与回滚流程。 |
| [money-oss-maintenance](skills/money-oss-maintenance/SKILL.md) | 维护人民币及世界货币展厅的 OSS 目录、版别、票样与流通实物、图片分级和设计故事；核对实际入口、发布顺序与线上验收。 |
| [website-assets-oss](skills/website-assets-oss/SKILL.md) | 获取指定网站的模型、贴图、全景和媒体，记录来源并校验文件，准备 OSS 上传和跨电脑交接；附 Matterport 适配与神庙项目接入说明。 |

## 使用

将所需技能的整个目录复制到目标 agent 支持的 skills 目录，保留 `SKILL.md`、`references/`、`scripts/` 等相对结构。

Codex 的个人技能目录通常是 `~/.codex/skills/`。安装后可这样调用：

```text
使用 $where-is-art-oss-maintenance 更新资源，以线上最新目录为基线，保留未涉及内容，完成校验、发布和验收。

使用 $money-oss-maintenance 为人民币补图，保留版别与票样，核对展厅实际入口后发布并验收。

使用 $website-assets-oss 获取指定神庙网站的素材，先验证模型和全景，再上传到已指定的 OSS 目录，返回资源索引和播放器接入说明。
```

其他 agent 可先阅读目标技能的 `SKILL.md`，按需读取其引用文档并运行辅助脚本。OSS 发布仍使用执行环境中已有的授权与凭据，仓库不保存密钥或账号配置。

两个 OSS 技能独立管理：名画使用 `where-is-art/`，货币使用 `currency-atlas/`。即使位于同一 bucket，也不共用目录 schema、入口或发布脚本。

`website-assets-oss` 使用任务明确指定的独立前缀，不替代上述业务目录流程。神庙素材可按其 `references/temple-atlas.md` 交接；下载记录、抓包、签名链接、媒体文件和凭据不提交到本仓库。

## 维护

- 新技能使用独立目录和清晰的触发描述；示例数据、凭据和线上资源快照不要混入。
- 技能的工作约定、依赖及适用范围以各自的 `SKILL.md` 为准。
- 修改脚本后运行对应测试。当前三个技能的辅助脚本需要 Node.js 22+：

  ```sh
  node --test skills/where-is-art-oss-maintenance/scripts/oss-audit.test.mjs
  node --test skills/money-oss-maintenance/scripts/audit-catalog.test.mjs
  node --test skills/website-assets-oss/scripts/assets.test.mjs
  ```
