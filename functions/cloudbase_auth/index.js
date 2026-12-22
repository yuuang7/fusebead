const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async () => {
  return {
    errCode: 0,
    errMsg: '',
    auth: JSON.stringify({}),
  }
}
