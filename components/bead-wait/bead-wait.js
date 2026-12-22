const COLORS = ['#2FA394', '#E57A99', '#E8B03A', '#5FA86A', '#8F82C4', '#5BA8C8', '#3BB8A8', '#5F5A58']
const PHASES = ['正在配色并统计每颗豆子的色号', '正在匹配色卡里的色号', '正在铺拼豆格', '正在绘制格内色号']

Component({
  properties: {
    title: { type: String, value: '正在把图片铺成格子' },
    hint: { type: String, value: '' },
    subtitle: { type: String, value: '' },
    variant: { type: String, value: 'compact' },
    progress: { type: Number, value: -1 }
  },

  data: {
    cells: [],
    phase: PHASES[0],
    displayPhase: PHASES[0],
    displayProgress: 8
  },

  observers: {
    subtitle(v) {
      if (v) this.setData({ displayPhase: v })
    },
    progress(v) {
      if (Number.isFinite(v) && v >= 0) {
        this.setData({ displayProgress: Math.min(100, Math.round(v)) })
      }
    }
  },

  lifetimes: {
    attached() {
      const cells = []
      for (let i = 0; i < 64; i++) {
        const col = i % 8
        const row = (i / 8) | 0
        cells.push({
          id: i,
          delay: ((col + row) * 0.09).toFixed(2),
          color: COLORS[(col + row * 3) % COLORS.length]
        })
      }
      const displayPhase = this.properties.subtitle || PHASES[0]
      this.setData({ cells, phase: PHASES[0], displayPhase })
      let step = 0
      this._phaseTimer = setInterval(() => {
        if (this.properties.subtitle) return
        step = (step + 1) % PHASES.length
        this.setData({ phase: PHASES[step], displayPhase: PHASES[step] })
      }, 2200)
      this._progress = 8
      this._progressTimer = setInterval(() => {
        if (Number.isFinite(this.properties.progress) && this.properties.progress >= 0) return
        if (this.properties.variant !== 'full') return
        const bump = this._progress < 60 ? 4 + Math.random() * 6 : 1 + Math.random() * 2
        this._progress = Math.min(92, this._progress + bump)
        this.setData({ displayProgress: Math.round(this._progress) })
      }, 900)
    },
    detached() {
      if (this._phaseTimer) clearInterval(this._phaseTimer)
      if (this._progressTimer) clearInterval(this._progressTimer)
    }
  }
})