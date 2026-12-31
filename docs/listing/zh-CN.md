Better EH 是一款适用于 e-hentai.org 和 exhentai.org 的用户脚本。它替换浏览、画廊、阅读器、收藏、My Home、排行榜、种子索引、My Tags、压缩包选择、新闻和设置页面，改用另一套布局，页面之间跳转时不再重新加载文档。其他页面保持站点原样。你的账号、收藏、标签和 GP 仍然在 E-Hentai 上。脚本不会把你的数据发送给第三方。它会从 GitHub 或 jsDelivr 下载公开的标签数据，所有设置都保存在你的浏览器里。

![使用演示数据的浏览结果](https://raw.githubusercontent.com/identity-morphism/better-eh/master/docs/screenshots/browse.webp)

_浏览结果。卡片沿用每个画廊自己缩略图的尺寸，并显示分类、评分、日期、页数和收藏标记。筛选条件会在多次访问之间保留。无限滚动为可选功能。_

### 改动内容

浏览和搜索页面改用封面网格。每张卡片的尺寸取自站点提供的画廊缩略图。分类芯片可以筛选列表。筛选条件和面板状态会在多次访问之间保留。

画廊页面重排了标题层级，标签按命名空间分组。点击标签会把它加入搜索，`Alt`+点击则排除它。你可以修改评分，也可以直接编辑自己的评论。收藏夹可以添加备注。压缩包选择器列出大小和 GP 价格，站点启用且免费或价格已知的选项可以在应用内下载。画廊页会链接到单独的种子列表页。阅读器会在 30 天内从你上次看的页面续读，卡片和画廊页上的 Queue 开关会把画廊加入继续阅读面板中的阅读队列。

阅读器有单页、双页跨页和连续滚动三种模式。适应高度模式支持缩放和平移。原始宽度模式可以滚动。阅读方向可以设为从右到左。默认在翻页方向确定前预取当前页前后各两页，翻页后只预取翻页方向的两页。翻页可以用键盘、点击区域和滑动。另有定时幻灯片选项，运行时会保持屏幕唤醒。

搜索框里的标签建议会在命名空间内补全名称。排序依据画廊数量和你以前选过的标签。带引号的短语、用 `$` 表示的精确匹配、排除项，以及 `f:` 和 `a:` 别名都支持。

账号页面也在应用内渲染。My Home 显示概览。收藏夹支持搜索、备注、排序和批量移动或删除。排行榜按画廊排名，ExHentai 上会隐藏该标签页。种子索引可以按状态和你自己的种子筛选。新闻页、My Tags 和带可编辑键位的设置页都包含在内。设置可以导出为 JSON 备份，其中包含阅读库、快捷标签、搜索历史和标签学习数据。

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

少数 GP 和账号操作仍在原版页面上进行。配额解锁、重置个人种子密钥、举报画廊和请愿都会打开站点页面。站点启用且免费或 GP 价格已知的压缩包选项可以在应用内下载。价格未知或 GP 不足的选项会保持禁用。

移动端 `/lofi/` 站点和 `/mpv/` 不会被替换。主题只有深色一种。

站点 HTML 改版可能导致页面失效。原版页面始终可以通过 `?eh_native=1` 打开。页面出错时请在 [GitHub](https://github.com/identity-morphism/better-eh/issues/new/choose) 反馈。

### 链接

[源码与文档](https://github.com/identity-morphism/better-eh) · [问题与反馈](https://github.com/identity-morphism/better-eh/issues) · [版本发布](https://github.com/identity-morphism/better-eh/releases)

截图使用 David Revoy 的 Pepper&Carrot 演示数据（CC BY 4.0）。
