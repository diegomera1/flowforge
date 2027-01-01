-- These are editable rule examples. No executions or approvals are fabricated.
INSERT OR IGNORE INTO rules VALUES
 ('reserve','Reserve inventory','order.created',0,'reserve',0,1,1,unixepoch()*1000),
 ('returns','Review customer credit','return.requested',0,'credit',1,1,1,unixepoch()*1000),
 ('restock','Replenish stock','stock.low',0,'reorder',0,1,1,unixepoch()*1000),
 ('digest','Hourly operations digest','hourly',0,'notify',0,1,1,unixepoch()*1000);
