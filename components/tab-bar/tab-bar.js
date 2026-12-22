const TAB_URLS = {
  index: '/pages/index/index',
  gallery: '/pages/gallery/gallery',
  sheets: '/pages/sheets/sheets',
  history: '/pages/history/history',
  mine: '/pages/mine/mine'
}

/** 非 Tab 底栏项（微信 Tab 上限 5）：用 navigateTo 打开，尽量复用栈内已有页 */
const STACK_ROUTES = {
  checkin: { route: 'pages/checkin/checkin', url: '/pages/checkin/checkin' }
}

function openStackPage(route, url) {
  const pages = getCurrentPages()
  const index = pages.findIndex((page) => page.route === route)
  if (index === pages.length - 1) return
  if (index >= 0) {
    wx.navigateBack({ delta: pages.length - 1 - index })
    return
  }
  wx.navigateTo({ url })
}

Component({
  properties: {
    active: {
      type: String,
      value: 'index'
    },
    badge: {
      type: Number,
      value: 0
    }
  },
  methods: {
    switchTab(e) {
      const name = e.currentTarget.dataset.name
      if (!name || name === this.data.active) return

      const stack = STACK_ROUTES[name]
      if (stack) {
        openStackPage(stack.route, stack.url)
        return
      }

      const url = TAB_URLS[name]
      if (!url) return
      wx.switchTab({ url })
    }
  }
})