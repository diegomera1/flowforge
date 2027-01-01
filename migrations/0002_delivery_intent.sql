CREATE TRIGGER new_run AFTER INSERT ON runs
BEGIN
 INSERT INTO journal(run_id,generation,label,at) VALUES(NEW.id,NEW.generation,NEW.state,NEW.updated);
 INSERT INTO dispatch(run_id,generation,kind,updated)
   SELECT NEW.id,NEW.generation,'start',NEW.updated WHERE NEW.state='queued';
END;

CREATE TRIGGER state_change AFTER UPDATE OF state ON runs WHEN NEW.state<>OLD.state
BEGIN
 INSERT INTO journal(run_id,generation,label,at) VALUES(NEW.id,NEW.generation,NEW.state,NEW.updated);
END;

CREATE TRIGGER restart_run AFTER UPDATE OF generation ON runs WHEN NEW.generation=OLD.generation+1
BEGIN
 UPDATE failures SET replayed=NEW.updated WHERE run_id=NEW.id AND generation=OLD.generation;
 INSERT INTO dispatch(run_id,generation,kind,updated) VALUES(NEW.id,NEW.generation,'start',NEW.updated);
END;

CREATE TRIGGER set_decision AFTER INSERT ON decisions
BEGIN
 UPDATE runs SET state=NEW.decision, updated=NEW.decided
   WHERE id=NEW.run_id AND generation=NEW.generation AND state='waiting';
 INSERT INTO dispatch(run_id,generation,kind,updated) VALUES(NEW.run_id,NEW.generation,'signal',NEW.decided);
END;

CREATE TRIGGER report_failure AFTER INSERT ON failures
BEGIN
 UPDATE runs SET state='dead',updated=NEW.recorded WHERE id=NEW.run_id AND generation=NEW.generation;
 INSERT OR IGNORE INTO dispatch(run_id,generation,kind,updated) VALUES(NEW.run_id,NEW.generation,'terminal',NEW.recorded);
END;

CREATE TRIGGER log_attempt AFTER INSERT ON attempts
BEGIN
 INSERT INTO journal(run_id,generation,label,at)
 VALUES(NEW.run_id,NEW.generation,'attempt.'||NEW.number||'.'||NEW.result,NEW.started);
END;

-- No alternate code path may issue a sensitive effect without a matching
-- approval for this exact generation.
CREATE TRIGGER protect_effect BEFORE INSERT ON effects
WHEN NOT EXISTS(
 SELECT 1 FROM runs r JOIN events e ON e.id=r.event_id WHERE r.id=NEW.run_id
   AND r.generation=NEW.generation AND r.action=NEW.action AND e.reference=NEW.reference
   AND e.amount=NEW.amount AND r.state='running'
   AND (r.review=0 OR EXISTS(SELECT 1 FROM decisions d WHERE d.run_id=r.id
    AND d.generation=r.generation AND d.decision='approved'))
)
BEGIN SELECT RAISE(ABORT,'approval_or_state_required'); END;
