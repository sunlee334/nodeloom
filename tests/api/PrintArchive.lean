import Model.ArchiveBudget

def main : IO Unit := ArchiveBudget.printVectors (ArchiveBudget.vectors ++ ArchiveBudget.generated)
