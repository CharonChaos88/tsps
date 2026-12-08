const { CombatSpecial, CombatMethod, CombatType } = require("../../../../game/content/combat/CombatSpecial");
const { PoisonClock } = require("../../../../game/content/combat/PoisonClock");

module.exports = function(api) {
    const special = CombatSpecial.register({
        id: "royal_sickle_poison",
        itemIds: [50003],
        drainAmount: 10,
        strengthMultiplier: 1.0,
        accuracyMultiplier: 1.0,
        combatMethod: new CombatMethod({
            type: () => CombatType.MELEE,
            attackSpeed: (player) => 4,
            calculateHit: (attacker, defender) => {
                const hit = 10;
                if (defender.isPlayer()) {
                    const playerDefender = defender.getAsPlayer();
                    playerDefender.getPoisonClock().start(30, "royal_sickle");
                }
                return hit;
            },
            start: (attacker, target) => {
                // Apply poison effect when the special attack is used
                if (target.isPlayer()) {
                    const playerTarget = target.getAsPlayer();
                    playerTarget.getPoisonClock().start(30, "royal_sickle");
                }
            }
        })
    });
    
    if (!special) {
        console.warn("Failed to register Royal Sickle special attack");
    }
};