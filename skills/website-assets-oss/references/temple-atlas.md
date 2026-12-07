# 神庙项目接入与跨电脑交接

以下是 2026-12-07 的项目事实，用于定位下一次任务；操作前读取目标电脑上的最新项目代码。这里的网页地址是来源线索，不是对每个来源都能完整导出的承诺。

## 项目和素材入口

- 项目仓库：`https://github.com/AnonBug/temple-atlas-demo`。目标电脑使用自己的 GitHub 授权获取；本技能仓库不附带私有项目源码。
- 线上站点：`https://temple.halfbvg.com/`。
- `src/data/destinations.ts`、`src/data/walkthroughs.ts`：神庙与外部漫游来源。
- `src/data/videoSources.ts`：360° 视频地址。
- `src/lib/matterportLocal.ts`、`src/components/OriginalTourLab.tsx`：阿布辛贝自建漫游的数据约定和播放器。
- `scripts/experiments/prepare-original-tour.mjs`、`scripts/package-original-tour.mjs`：项目原有转换和打包流程。先比对最新版消费者，再决定沿用还是使用本技能脚本。

| 神庙 | 已在项目中使用的来源 | 后续获取的注意点 |
| --- | --- | --- |
| 阿布辛贝 | `https://my.matterport.com/show/?m=sgMWWDvdKsV`，NAV3D | 已验证 Matterport 路线；签名链接需要在新电脑正常打开页面刷新。 |
| 埃德富 | `https://my.matterport.com/show/?m=Am9w6un4Pof` | 项目实测为局部殿室，不能按标题宣传整座神庙；采集者未核实。先用小样本验证当前格式。 |
| 卢克索 | `https://mused.com/guided/178/introduction-to-luxor-temple/`，入口 `https://mused.com/luxortemple/` | 先看当前播放器及实际依赖，不预设它和阿布辛贝同一数据协议。 |
| 卡尔纳克 | `https://www.aktiv-panorama.de/vr-touren/Karnak-Tempel_in_Luxor/`，Rüdiger Kottmann | 项目记录为 12 站摄影全景。解析站点、分片与导航配置；不能把全景图称为连续三维网格。 |
| 菲莱 | `https://assets.halfbvg.com/temple-atlas/videos/philae.mp4` | 已有 OSS 360° 视频。视频不等于可平移视点的三维重建。 |
| 丹德拉 | `https://assets.halfbvg.com/temple-atlas/videos/dendera.mp4` | 用户明确要求直接用链接、不下载或读取它；继续该任务时保留这个约束，除非用户修改要求。 |

Flyover Zone 的 SOG / 3DGS 试验属于另一套资源和渲染链路，不与 Matterport 的 DAM 网格、六面全景和机位位姿混用。按实际请求判断提供方。

## 阿布辛贝已验证的范围

- 124 个站点，三档六面全景共 2,232 张；步行连通区 122 站，另有 2 个独立高处站点。
- 50K DAM、24 张高低档网格贴图，加上全景共 2,257 个原始文件，783,113,720 字节；派生的 `stations.json`、`mesh.json` 另计。
- 解析结果 21 个网格部件、62,202 个顶点、55,123 个三角形。数字只用于该快照回归，不是所有神庙的格式要求。
- 当时 500K 网格清单标记可用，但实际获取返回 403；4K 全景不可用。它们没有包含在已下载集合中，也没有据此绕过访问控制。
- 当前自建漫游的“自由位置”可以与摄影机位不同，附近机位负责提供照片纹理。站点图用于导航参考；不要把下载的站点数量直接当作用户只能落脚的位置数量。

项目当前 `originalTourBase` 开发路径为 `/output/matterport-research/`，生产路径为 `/experiments/abu-original/`。这些漫游文件目前由应用服务器静态目录提供，**不是已迁移到 OSS**。开始迁移时重新核对代码，避免只上传 OSS 就声称网站已切换。

## OSS 命名与接入

已有视频使用 bucket `halfbvg-art-assets`，地域 `cn-shanghai`，公开域名 `https://assets.halfbvg.com`，前缀 `temple-atlas/videos/`。这些是目的地线索，执行前用目标电脑当前配置核对，不从旧电脑复制密钥。

新下载场景建议放独立版本目录，例如：

```json
{
  "bucket": "halfbvg-art-assets",
  "region": "cn-shanghai",
  "profile": "YOUR_EXISTING_PROFILE",
  "prefix": "temple-atlas/sources/edfu",
  "revision": "r20261207-01",
  "acl": "public-read",
  "publicBase": "https://assets.halfbvg.com"
}
```

`temple-atlas/sources/<temple-slug>/<revision>/` 是建议的新目录，**不代表已经存在或上线**。用实际任务日期和空闲版本名替换示例。不得借此覆盖已有视频、`where-is-art/` 或 `currency-atlas/`。

用户授权上传后，按 [OSS 发布与交接](oss.md) 验证目的地、执行计划、检查关键对象和 CORS。需要接入页面时，再修改消费者的数据根路径；如需同时支持多个神庙，将场景 URL、初始站点和地标做成场景配置。阿布辛贝的默认站点 114 和内部地标索引不能直接用于埃德富。

保持 `stations.json`、`mesh.json`、`panos/`、`panos-medium/`、`panos-low/`、`textures/`、`textures-low/` 的相对关系；查看当前渲染器是否支持所选图片后缀和分辨率回退。OSS 上传、页面接入和应用部署分别报告完成状态，按用户当次要求继续，不扩大到其他平台。

## 可交给另一台电脑的任务

```text
使用 $website-assets-oss，继续 temple-atlas-demo 的素材获取与 OSS 管理。
先读 references/temple-atlas.md 和最新项目代码，从埃德富开始，
再处理卢克索、卡尔纳克；每个来源先核实覆盖范围和当前实际请求。
在这台电脑重新取得有效资源链接，保存文件、SHA256、来源与缺失清单。
将校验通过的素材上传到已确认的 halfbvg-art-assets / cn-shanghai，
使用 temple-atlas/sources/<神庙>/<独立版本>/，保留原有对象。
返回每座神庙的 asset-index.json 地址、模型和全景入口、实际覆盖范围，
以及 React 播放器接入所需的数据结构说明。丹德拉视频只使用已有链接。
```

该示例包含 OSS 上传任务；只想盘点或本地下载时删掉上传句。完成后将公开索引地址和接入说明交回即可，无需共享浏览器凭据、抓包或旧电脑绝对路径。
