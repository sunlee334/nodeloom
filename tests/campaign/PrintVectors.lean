import Model.ProductPlacement

def main : IO Unit :=
  ProductPlacement.printVectors (ProductPlacement.vectors ++ ProductPlacement.generated)
