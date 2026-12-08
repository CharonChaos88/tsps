const { EquipmentEffects } = require("../../../../game/content/equipment/EquipmentEffects");

module.exports = function(api) {
    // Register poison equipment effects
    EquipmentEffects.register({
        id: "poison_equipment",
        type: "poison",
        effect: (player, item) => {
            // Apply poison effect when player wears an item with poison effect
            if (item && item.id === 50003) { // Royal Sickle
                // This could be used for passive poison effects or other equipment-based poison
                // For now, we'll just log it to show the system is working
                console.log(`Player wearing Royal Sickle - Poison effect applied`);
            }
        },
        remove: (player, item) => {
            // Remove poison effect when player removes an item with poison effect
            if (item && item.id === 50003) { // Royal Sickle
                console.log(`Player removed Royal Sickle - Poison effect removed`);
            }
        }
    });
};