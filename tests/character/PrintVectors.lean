import Model.CharacterSheet
def main : IO Unit := CharacterSheet.printVectors (CharacterSheet.cases ++ CharacterSheet.generated)
