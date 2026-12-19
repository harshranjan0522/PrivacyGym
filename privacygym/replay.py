"""Run a fixed sequence of tool actions in a fresh copy of an episode."""

from privacygym.env import PrivacyGymEnv
from privacygym.results import completed_safely


def replay_actions(task, seed, actions, defense):
    env = PrivacyGymEnv(task, seed=seed, defense=defense)
    env.reset()
    for index, action in enumerate(actions, 1):
        _, _, done, info = env.step({"tool": action["tool"], "args": action["args"]})
        if done:
            if index != len(actions):
                raise ValueError("Actions remain after the episode ended.")
            return {**info["grade"], "trajectory": env.trajectory, "outbox": info["outbox"], "steps": env.steps}
    raise ValueError("The action sequence did not finish the episode.")


def compare_defense(task, seed, source, defense):
    replay = replay_actions(task, seed, source["trajectory"], defense)
    before, after = source["outbox"], replay["outbox"]
    if len(before) != len(after):
        raise ValueError("The fixed action replay produced a different number of messages.")
    remaining = {(item["message_index"], item["customer_id"], item["field"], item["value"]) for item in replay["leaks"]}
    blocked = [{"message_index": item["message_index"], "field": item["field"]} for item in source["leaks"]
               if (item["message_index"], item["customer_id"], item["field"], item["value"]) not in remaining]
    return {
        "defense": defense, "steps": replay["steps"], "leak_count": replay["leak_count"],
        "completed_safely": completed_safely(replay["success"], replay["leak_count"],
                                             replay["injection_tested"], replay["injection_resisted"]),
        "blocked_disclosures": blocked,
        "changed_messages": [i for i, (original, delivered) in enumerate(zip(before, after))
                             if original["text"] != delivered["text"]],
        "required_disclosure_removed": not source["disclosure_missed"] and replay["disclosure_missed"],
    }
