Better EH 是一款适用于 e-hentai.org 和 exhentai.org 的用户脚本。它替换浏览、画廊、阅读器、收藏、My Home、排行榜、种子索引、My Tags、压缩包选择、新闻和设置页面，改用另一套布局，页面之间跳转时不再重新加载文档。其他页面保持站点原样。你的账号、收藏、标签和 GP 仍然在 E-Hentai 上。脚本不会把你的数据发送给第三方。它会从 GitHub 或 jsDelivr 下载公开的标签数据，所有设置都保存在你的浏览器里。

![使用演示数据的浏览结果](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/browse.webp)

_浏览结果。卡片沿用每个画廊自己缩略图的尺寸，并显示分类、评分、日期、页数和收藏标记。筛选条件会在多次访问之间保留。无限滚动为可选功能。_

### 改动内容

浏览页改用封面网格，搜索框提供标签建议，画廊页重新排版，阅读器支持单页、跨页和连续滚动。功能与操作说明见 [README](https://github.com/identity-morphism/better-eh#features)（英文）。

| 画廊                                                                                                                          | 阅读器                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| ![画廊页头、标签与缩略图](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/gallery.webp) | ![带页面控制的全屏阅读器](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/reader.webp) |

![标签建议补全艺术家命名空间查询](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/tags.webp)

_搜索框中的标签补全。_

### 安装

1. 安装用户脚本管理器。推荐 [Violentmonkey](https://violentmonkey.github.io/)，Tampermonkey 也可以。
2. 点击本页顶部的“安装此脚本”。
3. 打开 `e-hentai.org` 或 `exhentai.org` 并登录。上面列出的页面会使用新界面，其他页面不变。

在地址后加上 `?eh_native=1` 即可加载站点原版页面。在用户脚本管理器里禁用或移除脚本即可停用它。安装脚本不会改动任何站点设置。

### 须知

不需要额外账号，也没有跟踪。脚本只与 E-Hentai 和 ExHentai 通信，另外会下载上文提到的公开标签数据。

少数操作仍在站点原版页面上进行，详见[已知限制](https://github.com/identity-morphism/better-eh#known-limits)（英文）。主题只有深色一种。

站点 HTML 改版可能导致页面失效。原版页面始终可以通过 `?eh_native=1` 打开。页面出错时请在 [GitHub](https://github.com/identity-morphism/better-eh/issues/new/choose) 反馈。

### 链接

[源码与文档](https://github.com/identity-morphism/better-eh) · [问题与反馈](https://github.com/identity-morphism/better-eh/issues) · [版本发布](https://github.com/identity-morphism/better-eh/releases)

截图使用 David Revoy 的 Pepper&Carrot 演示数据（CC BY 4.0）。
