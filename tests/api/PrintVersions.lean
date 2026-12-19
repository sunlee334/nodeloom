import Model.VersionBudget

def main : IO Unit := VersionBudget.printVectors (VersionBudget.vectors ++ VersionBudget.generated)
