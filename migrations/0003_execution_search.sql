CREATE INDEX runs_page ON runs(created DESC,id DESC);
CREATE INDEX rules_page ON runs(rule_id,created DESC,id DESC);
CREATE INDEX state_page ON runs(state,created DESC,id DESC);
