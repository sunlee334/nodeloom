import Model.TileCrop
def main : IO Unit := TileCrop.printVectors (TileCrop.vectors ++ TileCrop.generated ++ [4194303, 4194304])
