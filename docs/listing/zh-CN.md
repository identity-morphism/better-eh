**让 E-Hentai 与 ExHentai 拥有现代画廊网站的观感与体验。**

Better EH 是一款用户脚本，重制你已经在用的页面——浏览结果、画廊、收藏、排行榜、种子站与阅读器——其余页面保持站点原样。它改变的是这些页面的外观与交互，而不是它们的功能：你的账号、收藏、标签与 GP 仍然留在 E-Hentai 上，不会把你的任何信息发送到其他地方。

![使用演示数据的浏览结果](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/browse.webp)

_浏览：真实的封面比例、分类、评分、页数与收藏标记；筛选条件设置一次即可，滚动时结果持续加载。_

### 改动内容

- **浏览与搜索** —— 用每个画廊自己的缩略图构建封面网格，保留真正重要的元数据，记住筛选条件，并支持可选的无限滚动。
- **画廊页面** —— 标题层级、可一键包含或排除的分组标签、评分、可原地编辑的评论、带备注的收藏夹、压缩包大小、种子、阅读器的续读位置，以及稍后阅读队列。
- **阅读器** —— 单页、双页跨页或连续滚动；适应高度或原始宽度；缩放、平移与从右到左；预取后续图片，让翻页近乎即时；支持键盘、点击区域、滑动，以及可选的定时幻灯片。
- **标签建议** —— 搜索框中的命名空间感知补全，按热度排序，支持 `f:`/`a:` 别名、引号短语与排除词。在画廊中点击标签可将其加入搜索，Alt+点击则排除。
- **你的账号** —— My Home 概览、可搜索与重排的收藏夹、排行榜（在 ExHentai 上隐藏该标签页）、种子索引、新闻页、My Tags，以及带可编辑键位映射和包含设置、阅读库与历史的 JSON 备份的设置页。

| 画廊                                                                                                                          | 阅读器                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| ![画廊页头、标签与缩略图](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/gallery.webp) | ![带页面控制的全屏阅读器](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/reader.webp) |

![标签建议补全艺术家命名空间查询](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/tags.webp)

_搜索框中的标签补全。_

### 安装

1. 安装用户脚本管理器——推荐 [Violentmonkey](https://violentmonkey.github.io/)，Tampermonkey 亦可。
2. 点击本页顶部的 **安装此脚本**。
3. 打开 `e-hentai.org` 或 `exhentai.org` 并照常登录。新界面会替换上述页面；其他页面保持不变。

随时在地址后加上 `?eh_native=1` 即可回到站点原版页面。若要完全停用脚本，请在用户脚本管理器中禁用或移除它——站点设置没有被改动。

### 须知

- **无需额外账号，无跟踪。** 脚本只与 E-Hentai/ExHentai 通信，并从 GitHub 或 jsDelivr 下载公开的标签数据。所有设置都保存在你的浏览器中。
- **部分 GP 与账号操作保持原生。** 配额解锁、重置个人种子密钥、举报画廊与请愿都会打开站点自己的页面；价格已知的压缩包可直接在页面内下载。
- **移动端 `/lofi/` 站点不会被重制。**
- **仅深色主题。**
- **站点改版可能导致页面失效。** 原版页面始终只差一个 `?eh_native=1`。页面问题最好在 [GitHub](https://github.com/identity-morphism/better-eh/issues/new/choose) 反馈。

### 链接

[源码与文档](https://github.com/identity-morphism/better-eh) · [问题与反馈](https://github.com/identity-morphism/better-eh/issues) · [版本发布](https://github.com/identity-morphism/better-eh/releases)

截图使用 David Revoy 的 Pepper&Carrot 演示数据（CC BY 4.0）。
