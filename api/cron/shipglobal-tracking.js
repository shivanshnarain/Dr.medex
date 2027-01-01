const app = require("../../server/index");

module.exports = (req, res) => {
  req.url = "/api/cron/shipglobal-tracking";
  req.originalUrl = req.url;
  return app(req, res);
};
